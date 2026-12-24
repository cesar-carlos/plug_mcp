import { z } from "zod";
import { OAuthError } from "../../domain/errors/oauth-error.js";
import type { PersonaManagementOfferItem } from "../../application/persona-v2/gestao/persona-management.js";
import {
  GESTAO_ACTIONS,
  GESTAO_NEW_AGENT_IDS_ACTION,
} from "../../domain/persona-v2/gestao-persistence.js";
import { escapeHtml } from "./browser-page.js";

const actionSchema = z.enum([...GESTAO_ACTIONS, GESTAO_NEW_AGENT_IDS_ACTION]);
const labels = {
  preparar_acao: "Solicitar revisão de ações da instalação pelo Client (sem execução pela IA)",
  consultar: "Consultar agentes e solicitações",
  solicitar: "Solicitar acesso aos agentes selecionados",
  reenviar: "Reenviar solicitações",
  solicitar_ids_novos: "Permitir solicitações a novos IDs fora da seleção nesta conta",
} satisfies Record<z.infer<typeof actionSchema>, string>;
interface Selection {
  grantId: string;
  actions: string[];
  agentIds: string[];
}
const uuid = z.uuid();
const accountLimit = 10;
const agentLimit = 100;
const fieldLimit = accountLimit * (agentLimit + actionSchema.options.length + 1);

export const accountFields = z
  .union([z.string().max(80), z.array(z.string().max(80)).max(fieldLimit)])
  .transform((raw) => (typeof raw === "string" ? [raw] : raw))
  .default([]);

// No data-choice-group, so bulk selection in other groups cannot change a management scope.
export function accountChoices(offers: readonly PersonaManagementOfferItem[] = []): string {
  return offers
    .map((offer) => {
      const box = (key: string, label: string) =>
        `<label class="choice"><input type="checkbox" name="clientManagement" value="${escapeHtml(offer.grantId + ":" + key)}"><span>${escapeHtml(label)}</span></label>`;
      const account = escapeHtml(offer.hubClientId);
      const expiry = new Date(offer.expiresAt).toLocaleString("pt-BR", { timeZone: "UTC" });
      const actions = offer.actions
        .map((action) =>
          box(
            action,
            labels[actionSchema.parse(action)] +
              (action === "preparar_acao" ? " · " + (offer.actionLabels ?? []).join(", ") : ""),
          ),
        )
        .join("");
      const agents = offer.agentIds.map((id) => box(id, id)).join("");
      return `<details class="consent-group"><summary>Gestão da conta ${account} · opcional</summary><fieldset class="section"><legend>Gestão da conta ${account}</legend><p>Até ${escapeHtml(expiry)} UTC. Para incluir esta conta, marque a conta, a ação de consulta e pelo menos um agente. Novos IDs exigem também solicitar acesso. Sem gestão, deixe todas as opções desta conta desmarcadas.</p>${box("conta", "Autorizar esta conta nesta conexão")}<h3>Ações</h3>${actions}<h3>Agentes</h3>${agents}</fieldset></details>`;
    })
    .join("");
}

export function selectedAccounts(fields: readonly string[]): Selection[] {
  const entries = new Map<string, Selection>();
  const seen = new Set<string>();
  const invalid = () => new OAuthError("invalid_request");
  for (const value of fields) {
    const [grantId, key, extra] = value.split(":");
    if (
      !grantId ||
      !key ||
      extra !== undefined ||
      !uuid.safeParse(grantId).success ||
      seen.has(value)
    ) {
      throw invalid();
    }
    seen.add(value);
    const entry = entries.get(grantId) ?? { grantId, actions: [], agentIds: [] };
    entries.set(grantId, entry);
    if (entries.size > accountLimit) {
      throw invalid();
    }
    if (key === "conta") {
      continue;
    }
    if (actionSchema.safeParse(key).success) {
      entry.actions.push(key);
    } else {
      if (!uuid.safeParse(key).success || entry.agentIds.length >= agentLimit) {
        throw invalid();
      }
      entry.agentIds.push(key);
    }
  }
  for (const entry of entries.values()) {
    if (
      !seen.has(entry.grantId + ":conta") ||
      !entry.agentIds.length ||
      !entry.actions.includes("consultar") ||
      (entry.actions.includes(GESTAO_NEW_AGENT_IDS_ACTION) && !entry.actions.includes("solicitar"))
    ) {
      throw invalid();
    }
  }
  return [...entries.values()];
}
