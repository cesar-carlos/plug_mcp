import type { Express, Request } from "express";
import type pg from "pg";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";
import { clientRpc } from "../plug-server/gestao-client-rpc.js";

import {
  actionChoice,
  actionKey,
  type PublishedAgentAction,
} from "../../application/persona-v2/gestao/action-reviews.js";
import type { PersonaManagement } from "../../application/persona-v2/gestao/persona-management.js";
export interface ActionStore {
  pool: pg.Pool;
  actions: PublishedAgentAction[];
  review?: PersonaManagement["reviewAction"];
}
interface Actor {
  sid: string;
  ownerId: string;
  personaId: string;
  linkId: string;
  version: number;
  clientId: string;
  access: string;
  origin: string;
}
const deny = () =>
  new PersonaV2Error(
    "AUTHORIZATION_DENIED",
    "Ação indisponível. Confira a conta, a credencial e a versão da ação.",
  );
const hash = (...values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
const execution = z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/);
const state = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "skipped",
  "cancelled",
  "killed",
  "timedOut",
  "interrupted",
  "unknown",
]);
const base = { accountRef: z.string().min(1).max(256) };
const target = { ...base, key: z.string().length(64), credential: z.string().min(16).max(4096) };
const reference = { ...target, id: z.uuid() };
const input = z.discriminatedUnion("step", [
  z.strictObject({ ...base, step: z.literal("list") }),
  z.strictObject({ ...base, step: z.literal("review"), review: z.uuid() }),
  z.strictObject({ ...target, step: z.literal("prepare"), review: z.uuid().optional() }),
  z.strictObject({ ...reference, step: z.literal("status") }),
  z.strictObject({
    ...reference,
    step: z.literal("run"),
    confirm: z.literal(true),
    review: z.uuid().optional(),
  }),
  z.strictObject({ ...reference, step: z.literal("cancel"), confirm: z.literal(true) }),
]);
interface Row {
  execution_id: string | null;
  claimed_at: Date | null;
  cancel_at: Date | null;
}
export function registerClientActions(
  app: Express,
  path: string,
  store: ActionStore,
  resolve: (req: Request, ref: string) => Promise<Actor>,
  rpc = clientRpc,
): void {
  app.post(path + "/acoes", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = input.safeParse(req.body);
    if (!parsed.success) throw deny();
    const body = parsed.data;
    const actor = await resolve(req, body.accountRef);
    const actions = store.actions.filter((a) => a.clientId === actor.clientId);
    if (body.step === "list") {
      res.json({
        actions: actions.map(actionChoice),
      });
      return;
    }
    if (body.step === "review") {
      if (!store.review) throw deny();
      const review = await store.review(body.review, actor);
      const chosen = actions.find((a) => actionKey(a) === review.key);
      if (!chosen) throw deny();
      res.json({ ...review, action: actionChoice(chosen) });
      return;
    }
    const action = actions.find((a) => actionKey(a) === body.key);
    if (!action) throw deny();
    const scope = (a: Actor) =>
      hash(a.origin, a.ownerId, a.personaId, a.linkId, a.version, a.clientId, action);
    const reviewId = "review" in body ? body.review : undefined;
    if (reviewId && body.step === "run" && body.id !== reviewId) throw deny();
    const checkReview = async (fresh: Actor) => {
      if (reviewId && (!store.review || (await store.review(reviewId, fresh)).key !== body.key))
        throw deny();
    };
    await checkReview(actor);
    const recheck = async () => {
      const fresh = await resolve(req, body.accountRef);
      if (scope(fresh) !== scope(actor) || fresh.sid !== actor.sid) throw deny();
      await checkReview(fresh);
      return fresh.access;
    };
    const id = body.step === "prepare" ? (reviewId ?? randomUUID()) : body.id;
    const sessionHash = reviewId ? hash("delegated", actor.sid, reviewId) : hash(actor.sid);
    const binding = [id, scope(actor), hash(id, body.credential), action.definitionHash];
    const intent = {
      action_id: action.actionId,
      idempotency_key: id,
      expected_definition_hash: action.definitionHash,
    };
    const definition = z.literal([action.definitionHash, `sha256:${action.definitionHash}`]);
    const discovered = z
      .object({ methods: z.array(z.object({ name: z.string() })) })
      .safeParse(await rpc(actor.origin, actor.access, action.agentId, "rpc.discover", {}));
    if (!discovered.success) throw deny();
    const available = (method: string) =>
      discovered.data.methods.some((m) => m.name === "agent.action." + method);
    const call = async (method: string, params: Record<string, unknown>) => {
      if (!available(method)) throw deny();
      return rpc(actor.origin, await recheck(), action.agentId, "agent.action." + method, {
        ...params,
        client_token: body.credential,
      });
    };
    const validate = async () => {
      const proof = z
        .object({
          valid: z.literal(true),
          definition_guard_version: z.literal(1),
          action_id: z.literal(action.actionId),
          definition_snapshot_hash: definition,
          would_replay_existing_execution: z.boolean(),
          existing_execution_id: execution.optional(),
        })
        .safeParse(await call("validateRun", intent));
      if (!proof.success) throw deny();
      return proof.data;
    };
    const pool = store.pool;
    if (body.step === "prepare" || body.step === "run") {
      if (
        !available("run") ||
        !available("getExecution") ||
        (await validate()).would_replay_existing_execution
      )
        throw deny();
      await recheck();
    }
    if (body.step === "prepare") {
      const reserved = await pool.query(
        "INSERT INTO gestao_action_v2 (id,scope_hash,credential_hash,definition_hash,session_hash,created_at) VALUES ($1,$2,$3,$4,$5,clock_timestamp()) ON CONFLICT (id) DO NOTHING",
        [...binding, sessionHash],
      );
      if (reserved.rowCount !== 1) throw deny();
      res.json({ id, status: "prepared" });
      return;
    }
    const where = "id=$1 AND scope_hash=$2 AND credential_hash=$3 AND definition_hash=$4";
    let result: { id: string; status: string; cancelRequested?: boolean } = {
      id,
      status: "unknown",
    };
    const snapshot = z.object({
      execution_id: execution,
      action_id: z.literal(action.actionId),
      status: state,
      definition_snapshot_hash: definition,
    });
    if (body.step === "run") {
      const claim = await pool.query(
        "UPDATE gestao_action_v2 SET claimed_at=clock_timestamp() WHERE " +
          where +
          " AND session_hash=$5 AND claimed_at IS NULL AND created_at>clock_timestamp()-interval '5 minutes'",
        [...binding, sessionHash],
      );
      if (claim.rowCount !== 1) throw deny();
      try {
        const reply = snapshot.parse(await call("run", intent));
        await pool.query(
          "UPDATE gestao_action_v2 SET execution_id=$5 WHERE " +
            where +
            " AND execution_id IS NULL",
          [...binding, reply.execution_id],
        );
        result.status = reply.status;
      } catch {
        /* A lost acknowledgement never releases the claim. */
      }
    } else {
      const row = (
        await pool.query<Row>(
          "SELECT execution_id,claimed_at,cancel_at FROM gestao_action_v2 WHERE " + where,
          binding,
        )
      ).rows[0];
      if (!row?.claimed_at) throw deny();
      let eid = row.execution_id;
      if (!eid && body.step === "status") {
        const proof = await validate();
        if (proof.would_replay_existing_execution && proof.existing_execution_id) {
          eid = proof.existing_execution_id;
          await pool.query(
            "UPDATE gestao_action_v2 SET execution_id=$5 WHERE " +
              where +
              " AND execution_id IS NULL",
            [...binding, eid],
          );
        }
      }
      if (eid) {
        const current = snapshot.safeParse(
          await call("getExecution", { execution_id: eid, include_output: false }),
        );
        if (!current.success || current.data.execution_id !== eid) throw deny();
        result = { id, status: current.data.status, cancelRequested: !!row.cancel_at };
        if (body.step === "cancel") {
          if (!available("cancel") || !["queued", "running"].includes(result.status)) throw deny();
          await recheck();
          const claim = await pool.query(
            "UPDATE gestao_action_v2 SET cancel_at=clock_timestamp() WHERE " +
              where +
              " AND execution_id=$5 AND cancel_at IS NULL",
            [...binding, eid],
          );
          if (claim.rowCount !== 1) throw deny();
          result = { id, status: "unknown", cancelRequested: true };
          try {
            await call("cancel", { execution_id: eid });
          } catch {
            /* Read the execution to confirm. */
          }
        }
      } else if (body.step === "cancel") throw deny();
    }
    await recheck();
    res.json(result);
  });
}
