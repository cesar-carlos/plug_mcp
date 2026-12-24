import type { Dialect, Source } from "./model";
import type { SourceForm } from "./source-form";

/** Combined W01 → W02 interface. W01 owns account/agent selection and the access request. */
export interface SourceConnectionContext {
  readonly personaId: string;
  readonly personaName: string;
  readonly accountRef: string;
  readonly accountLabel: string;
  readonly expectedClientId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly requestId?: string;
  readonly requestRevision?: string;
  readonly accessAttemptId?: string;
  readonly accessState: SourceAccessState;
  readonly holderDistinct: boolean;
}

export type SourceAccessState =
  "none" | "pending" | "approved" | "rejected" | "expired" | "revoked" | "unknown";

export type ConnectionSessionKind = "responsible" | "source_holder";

export type ConnectionPhase =
  | "compatible"
  | "need_request"
  | "waiting_decision"
  | "holder_entry"
  | "wrong_account"
  | "preview"
  | "revoked"
  | "uncertain"
  | "existing"
  | "saved";

export type ConnectionSimulationId =
  "approved" | "pending" | "wrong_account" | "revoked" | "lost_response" | "existing";

export interface SourceHolderCredentials {
  email: string;
  password: string;
  clientToken: string;
}

export interface SourceConnectionDraft {
  name: string;
  purpose: string;
  environment: string;
  dialect: Source["dialect"];
}

export interface SourcePreviewSummary {
  readonly accountLabel: string;
  readonly agentName: string;
  readonly database: string;
  readonly dialect: Dialect;
  readonly environment: string;
  readonly purpose: string;
  readonly physicalIdentity: string;
  readonly clientId: string;
}

export interface SimilarSource {
  readonly id: string;
  readonly name: string;
  readonly purpose: string;
  readonly database: string;
  readonly dialect: Dialect;
  readonly environment: string;
  readonly agentId: string;
  readonly accountLabel: string;
  readonly physicalIdentity: string;
  readonly clientId: string;
}

export interface SourceConnectionPreview {
  readonly attemptId: string;
  readonly previewRef: string;
  readonly revision: string;
  readonly expiresAt: string;
  readonly summary: SourcePreviewSummary;
  readonly similar: readonly SimilarSource[];
}

export type SourceAttemptStatus =
  | "preview"
  | "saved"
  | "uncertain"
  | "expired"
  | "cancelled"
  | "revoked"
  | "existing"
  | "wrong_account"
  | "pending";

export interface SourceAttemptRecord {
  readonly attemptId: string;
  readonly status: SourceAttemptStatus;
  readonly preview?: SourceConnectionPreview;
  readonly sourceId?: string;
  readonly fonte?: Source;
  readonly expectedAccountLabel?: string;
  readonly authenticatedAccountLabel?: string;
}

export interface HolderContinuation {
  readonly continuationRef: string;
  readonly personaId: string;
  readonly personaName: string;
  readonly expectedAccountRef: string;
  readonly expectedAccountLabel: string;
  readonly agentId: string;
  readonly purpose: string;
  readonly expiresAt: string;
}

export const SOURCE_CONNECTION_PATHS = {
  verify: (personaId: string): string => `/api/admin/personas/${personaId}/fontes/verificar`,
  commit: (personaId: string): string => `/api/admin/personas/${personaId}/fontes`,
  attempt: (personaId: string, attemptId: string): string =>
    `/api/admin/personas/${personaId}/fontes/tentativas/${attemptId}`,
  attempts: (personaId: string): string => `/api/admin/personas/${personaId}/fontes/tentativas`,
} as const;

export const SOURCE_CONNECTION_CODES = {
  accountMismatch: "SOURCE_ACCOUNT_MISMATCH",
  revoked: "ACCESS_REVOKED",
  existing: "SOURCE_ALREADY_REGISTERED",
  expired: "PREVIEW_EXPIRED",
  unconfirmed: "RESPONSE_UNCONFIRMED",
  pending: "ACCESS_PENDING",
} as const;

export function emptyHolderCredentials(): SourceHolderCredentials {
  return { email: "", password: "", clientToken: "" };
}

export function emptyConnectionDraft(): SourceConnectionDraft {
  return {
    name: "",
    purpose: "",
    environment: "desenvolvimento",
    dialect: "mssql",
  };
}

export function clearHolderCredentials(credentials: SourceHolderCredentials): void {
  credentials.email = "";
  credentials.password = "";
  credentials.clientToken = "";
}

export function hasHolderSecrets(credentials: SourceHolderCredentials): boolean {
  return !!(credentials.email || credentials.password || credentials.clientToken);
}

export function isConnectionDraftDirty(
  draft: SourceConnectionDraft,
  credentials: SourceHolderCredentials,
): boolean {
  return !!(
    draft.name ||
    draft.purpose ||
    draft.environment !== "desenvolvimento" ||
    draft.dialect !== "mssql" ||
    hasHolderSecrets(credentials)
  );
}

export const SOURCE_CONNECTION_HANDOFF_KEY = "se7e:source-connection-handoff";

const ACCESS_STATES: readonly SourceAccessState[] = [
  "none",
  "pending",
  "approved",
  "rejected",
  "expired",
  "revoked",
  "unknown",
];

export function parseSourceConnectionContext(value: unknown): SourceConnectionContext | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const accessState = ACCESS_STATES.find((item) => item === record.accessState);
  if (
    typeof record.personaId !== "string" ||
    typeof record.personaName !== "string" ||
    typeof record.accountRef !== "string" ||
    typeof record.accountLabel !== "string" ||
    typeof record.expectedClientId !== "string" ||
    typeof record.agentId !== "string" ||
    typeof record.agentName !== "string" ||
    typeof record.holderDistinct !== "boolean" ||
    !accessState
  ) {
    return undefined;
  }
  return {
    personaId: record.personaId,
    personaName: record.personaName,
    accountRef: record.accountRef,
    accountLabel: record.accountLabel,
    expectedClientId: record.expectedClientId,
    agentId: record.agentId,
    agentName: record.agentName,
    requestId: typeof record.requestId === "string" ? record.requestId : undefined,
    requestRevision:
      typeof record.requestRevision === "string" ? record.requestRevision : undefined,
    accessAttemptId:
      typeof record.accessAttemptId === "string" ? record.accessAttemptId : undefined,
    accessState,
    holderDistinct: record.holderDistinct,
  };
}

export function readSourceConnectionHandoff(storage: Storage): SourceConnectionContext | undefined {
  const raw = storage.getItem(SOURCE_CONNECTION_HANDOFF_KEY);
  if (!raw) {
    return undefined;
  }
  try {
    return parseSourceConnectionContext(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function writeSourceConnectionHandoff(
  storage: Storage,
  context: SourceConnectionContext,
): void {
  storage.setItem(SOURCE_CONNECTION_HANDOFF_KEY, JSON.stringify(context));
}

export function clearSourceConnectionHandoff(storage: Storage): void {
  storage.removeItem(SOURCE_CONNECTION_HANDOFF_KEY);
}

export function connectionAttemptStorageKey(personaId: string): string {
  return `se7e:source-connection:${personaId}`;
}

export function rememberConnectionAttempt(
  storage: Storage,
  personaId: string,
  attemptId: string,
): void {
  storage.setItem(connectionAttemptStorageKey(personaId), JSON.stringify({ attemptId }));
}

export function recalledConnectionAttempt(storage: Storage, personaId: string): string | undefined {
  const raw = storage.getItem(connectionAttemptStorageKey(personaId));
  if (!raw) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "attemptId" in parsed &&
      typeof parsed.attemptId === "string" &&
      parsed.attemptId
    ) {
      return parsed.attemptId;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function forgetConnectionAttempt(storage: Storage, personaId: string): void {
  storage.removeItem(connectionAttemptStorageKey(personaId));
}

export function connectionIdentityKey(context: SourceConnectionContext | undefined): string {
  if (!context) {
    return "";
  }
  return [context.personaId, context.accountRef, context.agentId].join(":");
}

export function connectionContextKey(context: SourceConnectionContext | undefined): string {
  if (!context) {
    return "";
  }
  return [
    connectionIdentityKey(context),
    context.requestId ?? "",
    context.requestRevision ?? "",
    context.accessState,
  ].join(":");
}

/** Empty previous is a delayed fill, not a persona/account/agent switch. */
export function isConnectionIdentitySwitch(previous: string, current: string): boolean {
  return !!previous && previous !== current;
}

export function phaseFromAccessState(state: SourceAccessState): ConnectionPhase {
  if (state === "none") {
    return "need_request";
  }
  if (state === "pending") {
    return "waiting_decision";
  }
  if (state === "approved") {
    return "holder_entry";
  }
  if (state === "revoked") {
    return "revoked";
  }
  return "waiting_decision";
}

export function connectionPhase(input: {
  context: SourceConnectionContext | undefined;
  replacing: boolean;
  sessionKind: ConnectionSessionKind;
  attempt?: SourceAttemptRecord;
  preview?: SourceConnectionPreview;
}): ConnectionPhase {
  if (!input.context || input.replacing) {
    return "compatible";
  }
  if (input.attempt?.status === "saved" && input.attempt.sourceId) {
    return "saved";
  }
  if (input.attempt?.status === "existing") {
    return "existing";
  }
  if (input.attempt?.status === "uncertain") {
    return "uncertain";
  }
  if (input.attempt?.status === "revoked") {
    return "revoked";
  }
  if (input.attempt?.status === "wrong_account") {
    return "wrong_account";
  }
  if (input.preview || input.attempt?.status === "preview") {
    return input.sessionKind === "responsible" ? "preview" : "holder_entry";
  }
  return phaseFromAccessState(input.context.accessState);
}

export function enterCorrectAccountLabel(accountLabel: string): string {
  return `Entrar com a ${accountLabel}`;
}

export function similarSourcesForPreview(
  sources: readonly SimilarSource[],
  summary: SourcePreviewSummary,
  agentId: string,
): SimilarSource[] {
  return sources.filter(
    (source) =>
      source.physicalIdentity === summary.physicalIdentity &&
      source.clientId === summary.clientId &&
      source.agentId === agentId,
  );
}

export function namesakeIsNotDuplicate(
  left: Pick<SimilarSource, "name" | "physicalIdentity" | "clientId" | "agentId">,
  right: Pick<SimilarSource, "name" | "physicalIdentity" | "clientId" | "agentId">,
): boolean {
  return (
    left.name === right.name &&
    (left.physicalIdentity !== right.physicalIdentity ||
      left.clientId !== right.clientId ||
      left.agentId !== right.agentId)
  );
}

export function distinctDatabasesOnSameAgent(
  left: Pick<SimilarSource, "agentId" | "physicalIdentity">,
  right: Pick<SimilarSource, "agentId" | "physicalIdentity">,
): boolean {
  return left.agentId === right.agentId && left.physicalIdentity !== right.physicalIdentity;
}

export function canCommitPreview(input: {
  phase: ConnectionPhase;
  sessionKind: ConnectionSessionKind;
  preview?: SourceConnectionPreview;
  now: number;
}): boolean {
  if (input.phase !== "preview" || input.sessionKind !== "responsible" || !input.preview) {
    return false;
  }
  return Date.parse(input.preview.expiresAt) > input.now;
}

export function shouldResendRegistration(phase: ConnectionPhase): boolean {
  return phase !== "uncertain" && phase !== "saved" && phase !== "existing";
}

export function allowsRetryAfterSuccess(phase: ConnectionPhase): boolean {
  return phase !== "saved" && phase !== "existing";
}

export function registrationGrantsAccess(_phase: ConnectionPhase): false {
  return false;
}

export function applyCompatibleAgent(
  form: SourceForm,
  boundAgentId: string | undefined,
): SourceForm {
  if (!boundAgentId || form.agentId === boundAgentId) {
    return form;
  }
  form.agentId = boundAgentId;
  return form;
}

export function neverFillClientFromEmail(
  expectedClientId: string,
  email: string,
): { clientId: string; email: string } {
  return { clientId: expectedClientId, email };
}

export function hubLinkTokenPresent(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    ("hubClientToken" in value ||
      "clientAgentToken" in value ||
      "hasClientToken" in value ||
      "linkToken" in value)
  );
}

export function attemptStatusFromLostResponse(): SourceAttemptStatus {
  return "uncertain";
}

export function resultHeading(phase: ConnectionPhase, accountLabel: string): string {
  if (phase === "saved") {
    return "Base conectada";
  }
  if (phase === "waiting_decision") {
    return "Aguardar a decisão";
  }
  if (phase === "wrong_account") {
    return enterCorrectAccountLabel(accountLabel);
  }
  if (phase === "revoked") {
    return "Cadastro interrompido";
  }
  if (phase === "uncertain") {
    return "Conferir resultado";
  }
  if (phase === "existing") {
    return "Abrir base existente";
  }
  if (phase === "need_request") {
    return "Solicitar acesso";
  }
  if (phase === "preview") {
    return "Revisar cadastro";
  }
  if (phase === "holder_entry") {
    return "Confirmar a conta da fonte";
  }
  return "Cadastrar base";
}

export function resultExplanation(phase: ConnectionPhase): string {
  if (phase === "saved") {
    return "Iniciar treinamento fica disponível. O cadastro não publica, não autoriza consulta e não amplia tokens.";
  }
  if (phase === "waiting_decision") {
    return "Retomar o mesmo pedido sem enviar outro e-mail. A etapa de credenciais aguarda a aprovação.";
  }
  if (phase === "wrong_account") {
    return "A aprovação continua com a conta solicitante. A conta autenticada não herda esse acesso. O responsável da persona permanece o mesmo.";
  }
  if (phase === "revoked") {
    return "Descartar os dados informados e explicar a revogação. Um novo pedido exige ação explícita.";
  }
  if (phase === "uncertain") {
    return "Retomar a tentativa original. Se o comprovante indicar sucesso, abrir a base pelo ID salvo. Enquanto houver dúvida, não reenviar o cadastro.";
  }
  if (phase === "existing") {
    return "Conferir a finalidade e as restrições. Preservar o treinamento e só criar outra fonte se houver um uso distinto confirmado pelo responsável.";
  }
  if (phase === "need_request") {
    return "A seleção de conta e agente continua no pedido. Este cadastro não copia o identificador escolhido.";
  }
  if (phase === "preview") {
    return "A prévia mostra conta, agente, banco, motor, ambiente, finalidade e cadastros semelhantes. Confirmar grava só esta fonte.";
  }
  if (phase === "holder_entry") {
    return "O titular da fonte informa o token técnico uma vez neste formulário protegido. O token do vínculo no hub não aparece nesta tela.";
  }
  return "O cadastro atual permanece disponível sem o contexto do pedido.";
}

export function connectionStepCopy(
  phase: ConnectionPhase,
  accountLabel: string,
): readonly { actor: string; via: string; text: string; state: "ok" | "wait" | "stop" }[] {
  const stopAt =
    phase === "waiting_decision" || phase === "need_request"
      ? 1
      : phase === "wrong_account"
        ? 2
        : phase === "holder_entry"
          ? 2
          : 3;
  const steps = [
    {
      actor: "Cliente",
      via: "Console ou IA",
      text: `${accountLabel} solicita acesso ao agente selecionado. O hub confere a conta e procura um pedido anterior.`,
    },
    {
      actor: "Proprietário",
      via: "Gestão do servidor",
      text:
        phase === "waiting_decision"
          ? "Já existe um pedido aguardando decisão. O proprietário pode revisá-lo na caixa de solicitações."
          : `O proprietário confere ${accountLabel} e o agente no navegador e aprova o pedido.`,
    },
    {
      actor: "Titular da base",
      via: "Navegador",
      text:
        phase === "wrong_account"
          ? `A conta autenticada não é ${accountLabel}. A autorização permanece com a conta solicitante.`
          : phase === "waiting_decision" || phase === "need_request"
            ? "A etapa de credenciais aguarda a aprovação."
            : `O titular de ${accountLabel} confirma a conta no navegador e informa o token técnico uma vez.`,
    },
    {
      actor: "MCP e agente",
      via: "Verificação",
      text:
        phase === "revoked"
          ? "O acesso foi revogado antes da confirmação. A verificação final recusa o cadastro."
          : phase === "uncertain"
            ? "O responsável confirmou o cadastro, mas a tela não recebeu a resposta."
            : phase === "existing"
              ? "Já existe uma fonte com a mesma identidade física, conta e vínculo nesta persona. O nome sozinho não basta."
              : phase === "wrong_account"
                ? "A verificação é interrompida antes de salvar qualquer credencial."
                : phase === "waiting_decision" || phase === "need_request"
                  ? "A base ainda não foi cadastrada."
                  : "O MCP verifica o acesso e a identidade física do banco. O responsável da persona revisa e confirma o cadastro.",
    },
  ] as const;
  return steps.map((step, index) => ({
    ...step,
    state: index === stopAt ? "stop" : index > stopAt ? "wait" : "ok",
  }));
}

export function discardOnSessionKindChange(
  from: ConnectionSessionKind,
  to: ConnectionSessionKind,
  credentials: SourceHolderCredentials,
): boolean {
  if (from === to) {
    return false;
  }
  clearHolderCredentials(credentials);
  return true;
}

export function previewExpired(preview: SourceConnectionPreview, now: number): boolean {
  return Date.parse(preview.expiresAt) <= now;
}
