import { z } from "zod";
import { OAuthError } from "../../../domain/errors/oauth-error.js";
import {
  decodeGestaoActions,
  GESTAO_ACTIONS,
  GESTAO_NEW_AGENT_IDS_ACTION,
  type GestaoConsentSelection,
} from "../../../domain/persona-v2/gestao-persistence.js";
import type { PersonaManagementOfferItem } from "./persona-management.js";

const selection = z
  .array(
    z.strictObject({
      grantId: z.uuid(),
      actions: z
        .array(z.enum([...GESTAO_ACTIONS, GESTAO_NEW_AGENT_IDS_ACTION]))
        .min(1)
        .max(5),
      agentIds: z.array(z.uuid()).min(1).max(100),
    }),
  )
  .max(10);

export interface PersonaManagementSelection {
  readonly grantId: string;
  readonly actions: readonly string[];
  readonly agentIds: readonly string[];
}

/** Re-read immutable grants under the token lock. Never merge authority across accounts. */
export function personaOAuthSelection(
  raw: unknown,
  offered: readonly string[],
  current: readonly PersonaManagementOfferItem[],
  deadline: number,
  now: number,
): GestaoConsentSelection {
  const result = selection.safeParse(raw);
  if (!result.success) throw new OAuthError("access_denied");
  const accounts = new Set<string>();
  const entries = result.data.map(({ grantId, actions, agentIds }) => {
    const grant = current.find((item) => item.grantId === grantId);
    if (
      !grant ||
      !offered.includes(grantId) ||
      accounts.has(grant.accountLinkId) ||
      new Set(actions).size !== actions.length ||
      new Set(agentIds).size !== agentIds.length ||
      !actions.includes("consultar") ||
      (actions.includes(GESTAO_NEW_AGENT_IDS_ACTION) && !actions.includes("solicitar")) ||
      actions.some((action) => !grant.actions.includes(action)) ||
      agentIds.some((id) => !grant.agentIds.includes(id))
    )
      throw new OAuthError("access_denied");
    accounts.add(grant.accountLinkId);
    const expiresAt = Math.min(deadline, Date.parse(grant.expiresAt));
    if (!Number.isFinite(expiresAt) || expiresAt <= now) throw new OAuthError("access_denied");
    return {
      grantId,
      accountLinkId: grant.accountLinkId,
      accountLinkVersion: grant.accountLinkVersion,
      ...decodeGestaoActions(actions),
      agentIds,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  });
  return { entries };
}
