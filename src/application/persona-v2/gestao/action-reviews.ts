import { createHash } from "node:crypto";
import { PersonaV2Error, type ConsumerIdentity } from "../../../domain/persona-v2/model.js";

export interface PublishedAgentAction {
  agentId: string;
  actionId: string;
  definitionHash: string;
  clientId: string;
  label: string;
}

const digest = (...values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
export const actionKey = (action: PublishedAgentAction): string => digest(action);
export const actionChoice = (
  action: PublishedAgentAction,
): Pick<PublishedAgentAction, "label" | "agentId" | "actionId"> & { key: string } => ({
  key: actionKey(action),
  label: action.label,
  agentId: action.agentId,
  actionId: action.actionId,
});
export interface ActionReviewActor {
  personaId: string;
  linkId: string;
  version: number;
  clientId: string;
}
export interface ActionReview {
  readonly identity: ConsumerIdentity;
  readonly accountRef: string;
  readonly revision: number;
  readonly clientId: string;
  readonly grantId: string;
  readonly key: string;
  readonly agentId: string;
  readonly attemptId: string;
}
export interface ActionReceipt {
  readonly claimed: boolean;
  readonly linked: boolean;
  readonly cancellationClaimed: boolean;
}
export interface VerifiedReview {
  readonly key: string;
  readonly expiresAt: string;
  readonly tokenId: string;
  readonly oauth: boolean;
}
interface ReviewStatus {
  readonly id?: string;
  readonly expiresAt?: string;
  readonly state: string;
  readonly instructions?: string;
}
const reviewDenied = () =>
  new PersonaV2Error(
    "AUTHORIZATION_DENIED",
    "Revisão indisponível. Confira a conta, a ação e a validade.",
  );

// An expired OAuth access token can never be used to approve an outstanding
// review. A new access token of the same connection can still inspect its receipt.
function reference(input: ActionReview) {
  const { identity, accountRef, revision, clientId, grantId, key, agentId, attemptId } = input;
  const hash = digest(
    "action-review-v1",
    identity.personaId,
    identity.personaVersion,
    identity.tokenId,
    identity.tokenVersion,
    identity.grant?.id ?? null,
    accountRef,
    revision,
    clientId,
    grantId,
    key,
    agentId,
    attemptId,
  );
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "8" + hash.slice(13, 16),
    "a" + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
}
interface PendingReview {
  readonly input: ActionReview;
  readonly expires: number;
}

/** Volatile, bounded queue. The actual preparation and single-use claim live in journal 0060. */
export class PersonaActionReviews {
  private readonly pending = new Map<string, PendingReview>();
  constructor(
    readonly catalog: readonly PublishedAgentAction[],
    private readonly now: () => Date,
    private readonly read: (id: string, definitionHash: string) => Promise<ActionReceipt | null>,
  ) {}
  async request(
    input: ActionReview,
    definitionHash: string,
    create: boolean,
  ): Promise<ReviewStatus> {
    const id = reference(input);
    const row = await this.read(id, definitionHash);
    if (row) {
      return {
        id,
        state: row.cancellationClaimed
          ? "cancelamento_solicitado"
          : row.linked
            ? "execucao_identificada"
            : row.claimed
              ? "desfecho_incerto"
              : "previa_registrada",
      };
    }
    const now = +this.now();
    for (const [key, item] of this.pending) if (item.expires <= now) this.pending.delete(key);
    const prior = this.pending.get(id);
    if (!create && !prior) return { state: "sem_confirmacao" };
    if (!prior) {
      if (this.pending.size >= 1000) throw reviewDenied();
      this.pending.set(id, {
        input,
        expires: Math.min(now + 5 * 60_000, input.identity.grant?.expiresAt ?? Infinity),
      });
    }
    const item = this.pending.get(id)!;
    return {
      id,
      state: "aguardando_client",
      expiresAt: new Date(item.expires).toISOString(),
      instructions:
        "Em Minhas contas, selecione a conta vinculada em Ações publicadas do agente e confira a referência da IA. Apenas o Client pode confirmar.",
    };
  }
  async verify(
    id: string,
    actor: ActionReviewActor,
    authorize: (input: ActionReview) => Promise<void>,
  ): Promise<VerifiedReview> {
    const item = this.pending.get(id);
    if (!item || item.expires <= +this.now()) throw reviewDenied();
    const input = item.input;
    if (
      input.accountRef !== actor.linkId ||
      input.revision !== actor.version ||
      input.clientId !== actor.clientId ||
      input.identity.personaId !== actor.personaId
    )
      throw reviewDenied();
    await authorize(input);
    if (item.expires <= +this.now() || this.pending.get(id) !== item) throw reviewDenied();
    return {
      key: input.key,
      expiresAt: new Date(item.expires).toISOString(),
      tokenId: input.identity.tokenId,
      oauth: !!input.identity.grant,
    };
  }
}
