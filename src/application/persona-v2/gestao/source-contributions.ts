import { z } from "zod";
import { pareceSegredoEmTexto } from "../../../domain/entities/parece-segredo.js";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";
import type {
  PersonaBrowserCommitGuard,
  PersonaSetup,
} from "../../../domain/ports/persona-security.port.js";
import type { PersonaServices, PersonaTransaction } from "../../../domain/ports/persona-v2.port.js";
import type { PersonaAdministration } from "../administration.js";

const metadata = z.strictObject({
  name: z.string().trim().min(1).max(200),
  purpose: z.string().trim().min(1).max(5000),
  environment: z.string().trim().min(1).max(100),
  agentId: z.uuid(),
  dialect: z.enum(["postgres", "mssql", "sybase"]),
});
const credentials = z.strictObject({
  email: z.email().max(320),
  password: z.string().min(1).max(1024),
  clientToken: z.string().min(1).max(8192),
});
export const setupSourceSchema = metadata.extend(credentials.shape);
const command = z.discriminatedUnion("step", [
  credentials.extend({ step: z.literal("authorize"), id: z.uuid(), confirmed: z.literal(true) }),
  z.strictObject({
    step: z.literal("confirm"),
    id: z.uuid(),
    review: z.uuid(),
    confirmed: z.literal(true),
  }),
  z.strictObject({ step: z.literal("discard"), id: z.uuid(), confirmed: z.literal(true) }),
]);

interface Invitation {
  setup: PersonaSetup;
  ownerId: string;
  clientId: string;
  id: string;
  details: z.infer<typeof metadata>;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
  pending: boolean;
  proof?: {
    sessionId: string;
    cipher: string;
    identityHash: string;
    database: string;
    review?: { sessionId: string; id: string };
  };
}
type ContributionView = Invitation["details"] & {
  id: string;
  persona: string;
  personaId: string;
  clientId: string;
  expiresAt: string;
  role: "owner" | "source";
  ready: boolean;
  database?: string;
  review?: string;
  similar?: { id: string; name: string; purpose: string; environment: string }[];
};
const denied = () =>
  new PersonaV2Error("AUTHORIZATION_DENIED", "Convite indisponível ou expirado.");

/** Only the active Client's console may supply credentials. The owner sees metadata only. */
export class SourceContributions {
  private readonly invitations = new Map<string, Invitation>();

  constructor(
    private readonly s: PersonaServices,
    private readonly admin: PersonaAdministration,
    private readonly check: (setup: PersonaSetup, ownerId: string) => Promise<string>,
    private readonly guard: (setup: PersonaSetup) => PersonaBrowserCommitGuard,
  ) {}

  async required(setup: PersonaSetup): Promise<boolean> {
    if (!setup.approvedAccess) return false;
    const { identity, approvedAccess } = setup;
    return this.s.repository.transaction(
      { personaIds: [identity.personaId], tokenIds: [] },
      async (tx) => {
        const persona = await tx.findPersona(identity.personaId);
        const owner = persona?.active ? await tx.findOwnerById?.(persona.ownerId) : undefined;
        if (owner?.hubOrigin !== this.s.ownerAuth.hubOrigin) throw denied();
        return owner.hubClientId !== approvedAccess.clientId;
      },
    );
  }

  async invite(
    setup: PersonaSetup,
    ownerId: string,
    raw: unknown,
  ): Promise<{ invited: true; completed: false }> {
    const { confirmed, ...details } = metadata
      .extend({ confirmed: z.literal("invite") })
      .parse(raw);
    const target = setup.approvedAccess;
    if (
      !confirmed ||
      target?.agentId !== details.agentId ||
      setup.purpose !== "source_create" ||
      pareceSegredoEmTexto([details.name, details.purpose, details.environment].join("\n"))
    )
      throw denied();
    await this.check(setup, ownerId);
    const entries = Array.from(this.invitations.values());
    const expiresAt = setup.expiresAt.getTime();
    const ttl = expiresAt - this.s.now().getTime();
    if (
      ttl <= 0 ||
      entries.length >= 500 ||
      entries.some((i) => i.setup.hash === setup.hash) ||
      entries.filter((i) => i.ownerId === ownerId || i.clientId === target.clientId).length >= 10
    )
      throw denied();
    const id = this.s.crypto.randomId();
    const timer = setTimeout(() => this.invitations.delete(id), ttl);
    timer.unref();
    this.invitations.set(id, {
      setup,
      id,
      ownerId,
      clientId: target.clientId,
      details,
      expiresAt,
      timer,
      pending: false,
    });
    return { invited: true as const, completed: false as const };
  }

  private discard(item: Invitation) {
    clearTimeout(item.timer);
    this.invitations.delete(item.id);
    delete item.proof;
  }

  logout(sessionId: string): void {
    for (const item of this.invitations.values()) {
      if (item.proof?.sessionId === sessionId || item.proof?.review?.sessionId === sessionId)
        this.discard(item);
    }
  }

  private live(item: Invitation, sessionId: string) {
    const now = this.s.now();
    if (
      this.invitations.get(item.id) !== item ||
      item.expiresAt <= now.getTime() ||
      !this.s.sessions.find(sessionId, now) ||
      (item.proof && !this.s.sessions.find(item.proof.sessionId, now))
    )
      throw denied();
  }

  private async requireContributor(item: Invitation, sessionId: string) {
    // Its authentication errors belong to a different browser session.
    const session = await this.admin.validateSession(sessionId).catch(() => null);
    if (session?.owner.hubClientId !== item.clientId) throw denied();
  }

  async list(sessionId: string): Promise<{ items: ContributionView[] }> {
    const { owner } = await this.admin.validateSession(sessionId);
    const items: ContributionView[] = [];
    for (const item of Array.from(this.invitations.values())) {
      const responsible = owner.id === item.ownerId;
      if (item.pending || (!responsible && owner.hubClientId !== item.clientId)) continue;
      try {
        const persona = await this.check(item.setup, item.ownerId);
        const common = {
          ...item.details,
          id: item.id,
          persona,
          personaId: item.setup.identity.personaId,
          clientId: item.clientId,
          expiresAt: new Date(item.expiresAt).toISOString(),
          role: responsible ? "owner" : "source",
        } as const;
        const proof = item.proof;
        if (responsible && proof) {
          await this.requireContributor(item, proof.sessionId);
          const similar = (await this.admin.listSources(sessionId, common.personaId))
            .filter(
              (s) => s.identityHash === proof.identityHash && s.agentId === item.details.agentId,
            )
            .map((s) => ({
              id: s.id,
              name: s.name,
              environment: s.environment,
              purpose: s.purpose,
            }));
          this.live(item, sessionId);
          if (item.pending) continue;
          proof.review = { sessionId, id: this.s.crypto.randomId() };
          items.push({
            ...common,
            ready: true,
            database: proof.database,
            review: proof.review.id,
            similar,
          });
        } else {
          this.live(item, sessionId);
          items.push({ ...common, ready: !!proof });
        }
      } catch {
        // A revoked or unavailable link cannot disclose a pending invitation.
        if (
          item.expiresAt <= this.s.now().getTime() ||
          (item.proof && !this.s.sessions.find(item.proof.sessionId, this.s.now()))
        )
          this.discard(item);
      }
    }
    if (!this.s.sessions.find(sessionId, this.s.now())) throw denied();
    return { items: items.filter((item) => this.invitations.has(item.id)) };
  }

  async act(
    sessionId: string,
    raw: unknown,
  ): Promise<{ sourceId: string } | { authorized: true } | { discarded: true }> {
    const cmd = command.parse(raw);
    const { owner, expiresAt } = await this.admin.validateSession(sessionId);
    const item = this.invitations.get(cmd.id);
    if (!item || item.pending || (owner.id !== item.ownerId && owner.hubClientId !== item.clientId))
      throw denied();
    if (cmd.step === "discard") {
      this.discard(item);
      return { discarded: true };
    }
    item.pending = true;
    try {
      this.live(item, sessionId);
      await this.check(item.setup, item.ownerId);
      this.live(item, sessionId);
      if (cmd.step === "authorize") {
        if (owner.hubClientId !== item.clientId || item.proof || !this.s.sourceVerifier)
          throw denied();
        const secrets = { email: cmd.email, password: cmd.password, clientToken: cmd.clientToken };
        const proof = await this.s.sourceVerifier.verify({
          ...secrets,
          agentId: item.details.agentId,
          dialect: item.details.dialect,
          expectedClientId: item.clientId,
        });
        if (
          proof.active !== true ||
          proof.clientId !== item.clientId ||
          proof.dialect !== item.details.dialect ||
          !proof.identityHash ||
          !proof.database
        )
          throw denied();
        await this.admin.validateSession(sessionId);
        await this.check(item.setup, item.ownerId);
        this.live(item, sessionId);
        item.expiresAt = Math.min(item.expiresAt, expiresAt.getTime());
        clearTimeout(item.timer);
        item.timer = setTimeout(() => this.discard(item), item.expiresAt - this.s.now().getTime());
        item.timer.unref();
        item.proof = {
          sessionId,
          cipher: this.s.crypto.encrypt(JSON.stringify(secrets)),
          database: proof.database,
          identityHash: proof.identityHash,
        };
        return { authorized: true };
      }
      const proof = item.proof;
      if (
        owner.id !== item.ownerId ||
        !proof ||
        proof.review?.sessionId !== sessionId ||
        proof.review.id !== cmd.review
      )
        throw denied();
      delete proof.review;
      try {
        await this.requireContributor(item, proof.sessionId);
        this.live(item, sessionId);
        const guard = this.guard(item.setup);
        const source = await this.admin.addSource(
          sessionId,
          {
            ...item.details,
            ...credentials.parse(JSON.parse(this.s.crypto.decrypt(proof.cipher))),
            personaId: item.setup.identity.personaId,
            database: proof.database,
            expectedClientId: item.clientId,
            expectedIdentityHash: proof.identityHash,
          },
          {
            beforeWrite: async () => {
              await this.requireContributor(item, proof.sessionId);
              await guard.beforeWrite();
              this.live(item, sessionId);
            },
            commit: async (tx) => {
              await this.preventDuplicate(item, proof.identityHash, tx);
              this.live(item, sessionId);
              await guard.commit(tx);
            },
            finish: async (tx, id) => {
              await guard.finish(tx, id);
              this.live(item, sessionId);
            },
          },
        );
        return { sourceId: source.id };
      } finally {
        this.discard(item);
      }
    } finally {
      item.pending = false;
    }
  }

  private async preventDuplicate(item: Invitation, identityHash: string, tx: PersonaTransaction) {
    const { personaId } = item.setup.identity;
    if (!tx.gestaoFonte) throw denied();
    for (const s of await tx.listSources(personaId)) {
      if (
        s.identityHash === identityHash &&
        s.agentId === item.details.agentId &&
        s.purpose === item.details.purpose &&
        s.environment === item.details.environment &&
        (await tx.gestaoFonte.sourceClient(personaId, s.id))?.hubClientId === item.clientId
      )
        throw new PersonaV2Error(
          "OPERATION_CONFLICT",
          "Já existe um cadastro para esta conta, base, ambiente e finalidade.",
        );
    }
  }
}
