import type { HubManagementGrants } from "../plug-server/gestao-grants.adapter.js";
import { registerPersonaPermissions } from "./gestao-persona-permissions.js";
import type { Express, Request } from "express";
import { z } from "zod";
import { GestaoPersonaAuthorization } from "../../application/persona-v2/gestao-persona-authorization.js";
import type { PersonaAdministration } from "../../application/persona-v2/administration.js";
import type { PersonaRepositoryPort } from "../../domain/ports/persona-v2.port.js";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

import { registerClientActions, type ActionStore } from "./gestao-client-actions.js";
const path = "/api/admin/personas/:personaId/contas";
const denied = () => new PersonaV2Error("AUTHORIZATION_DENIED", "Conta ou persona indisponível.");
const project = ({
  id,
  hubClientId,
  version,
  status,
}: {
  id: string;
  hubClientId: string;
  version: number;
  status: string;
}) => ({ id, hubClientId, version, status });

export function registerPersonaAccountRoutes(
  app: Express,
  session: (cookie: string | undefined) => string,
  deps: {
    actionStore?: ActionStore;
    grants: HubManagementGrants;
    mcpOrigin: string;
    repository: PersonaRepositoryPort;
    validateSession: PersonaAdministration["validateSession"];
    now: () => Date;
    hubOrigin: string;
    current: (sessionId: string, ownerId: string) => boolean;
    resolve: (
      id: string,
      ref: string,
    ) => Promise<{ clientId: string; status: string; hubAccessToken?: string | undefined }>;
  },
): void {
  registerPersonaPermissions(app, session, deps);
  async function withOwner<T>(
    req: Request,
    action: (links: GestaoPersonaAuthorization, personaId: string, clientId?: string) => Promise<T>,
    ref?: string,
  ) {
    const personaId = z.uuid().parse(req.params.personaId);
    const sessionId = session(req.get("cookie"));
    const { owner } = await deps.validateSession(sessionId);
    // Never wait on the Hub while holding persona locks.
    const account = ref ? await deps.resolve(sessionId, ref) : undefined;
    if (account && account.status !== "active") throw denied();
    return deps.repository.transaction({ personaIds: [personaId], tokenIds: [] }, async (tx) => {
      const persona = await tx.findPersona(personaId);
      if (
        !persona?.active ||
        persona.ownerId !== owner.id ||
        !tx.gestaoVinculos ||
        !deps.current(sessionId, owner.id)
      )
        throw denied();
      await tx.setAdministrativeActor(owner.id);
      const result = await action(
        new GestaoPersonaAuthorization(tx.gestaoVinculos),
        personaId,
        account?.clientId,
      );
      if (!deps.current(sessionId, owner.id)) throw denied();
      return result;
    });
  }
  if (deps.actionStore)
    registerClientActions(app, path, deps.actionStore, async (req, ref) => {
      const sid = session(req.get("cookie"));
      const account = await deps.resolve(sid, ref);
      if (!account.hubAccessToken || account.status !== "active") throw denied();
      const { owner } = await deps.validateSession(sid);
      const link = await withOwner(req, async (links, id) => {
        const item = (await links.listAccountLinks(id)).find(
          (l) =>
            l.status === "active" &&
            l.hubOrigin === deps.hubOrigin &&
            l.hubClientId === account.clientId,
        );
        if (!item) throw denied();
        return item;
      });
      return {
        sid,
        ownerId: owner.id,
        personaId: z.uuid().parse(req.params.personaId),
        linkId: link.id,
        version: link.version,
        clientId: account.clientId,
        access: account.hubAccessToken,
        origin: deps.hubOrigin,
      };
    });
  app.get(path, async (req, res) => {
    const contas = await withOwner(req, async (links, id) =>
      (await links.listAccountLinks(id))
        .filter((l) => l.status === "active" && l.hubOrigin === deps.hubOrigin)
        .map(project),
    );
    res.set("Cache-Control", "no-store").json({ contas });
  });
  app.post(path, async (req, res) => {
    const { attemptId, accountRef } = z
      .strictObject({ attemptId: z.uuid(), accountRef: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/) })
      .parse(req.body);
    const conta = await withOwner(
      req,
      async (links, personaId, hubClientId) => {
        if (!hubClientId) throw denied();
        const history = await links.listAccountLinks(personaId);
        if (history.some((l) => l.id === attemptId))
          throw new PersonaV2Error(
            "OPERATION_CONFLICT",
            "Tentativa já utilizada. Atualize a lista.",
          );
        return project(
          await links.linkAccount({
            id: attemptId,
            personaId,
            hubOrigin: deps.hubOrigin,
            hubClientId,
          }),
        );
      },
      accountRef,
    );
    res.status(201).json({ conta });
  });
  app.post(path + "/:linkId/desvincular", async (req, res) => {
    const linkId = z.uuid().parse(req.params.linkId);
    const { expectedVersion } = z
      .strictObject({ expectedVersion: z.int().positive() })
      .parse(req.body);
    await withOwner(req, async (links, id) => {
      if (
        !(await links.listAccountLinks(id)).some(
          (l) => l.id === linkId && l.hubOrigin === deps.hubOrigin,
        )
      )
        throw denied();
      await links.unlinkAccount(id, linkId, expectedVersion, deps.now());
    });
    res.status(204).end();
  });
}
