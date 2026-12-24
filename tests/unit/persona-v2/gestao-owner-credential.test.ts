import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  gestaoOwnerActionsFromCatalog,
  gestaoOwnerConsentFromSelection,
  gestaoOwnerConsentFromTokenSummaries,
  gestaoOwnerCredentialLooksLikeJwt,
} from "../../../src/application/persona-v2/gestao-owner-credential.js";
import { gestaoCeilingGrantId } from "../../../src/domain/persona-v2/gestao-oauth-record.js";
import { parseGestaoOwnerConsent } from "../../../src/application/persona-v2/gestao-owner-tools.js";

const grantId = "dddddddd-dddd-4ddd-8ddd-ddddddddddd3";
const tokenId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4";
const agentA = "44444444-4444-4444-8444-444444444444";

describe("T02 consentimento a partir da credencial M06", () => {
  it("mapeia listar_* só no runtime T02 e sem vínculo não vira consultar no M05", () => {
    expect(
      gestaoOwnerActionsFromCatalog([
        "listar_meus_agentes",
        "listar_solicitacoes_recebidas",
        "preparar_decisao_de_acesso",
      ]),
    ).toEqual(["consultar", "preparar_decisao"]);
    expect(gestaoOwnerActionsFromCatalog(["solicitar", "reenviar"])).toEqual([]);
  });

  it("selectedGrantIds vazio é zero poder e o campo nunca é omitido", () => {
    const empty = gestaoOwnerConsentFromSelection({
      connectionId: tokenId,
      grantId,
      accountRef: tokenId,
      revision: 1,
      selection: { accountLinkIds: [], actions: [], agentIds: [] },
    });
    expect("selectedGrantIds" in empty).toBe(true);
    expect(empty.selectedGrantIds).toEqual([]);
    expect(empty.grants).toEqual([]);
    expect(empty.personaId).toBeNull();
    expect(parseGestaoOwnerConsent(empty).selectedGrantIds).toEqual([]);
    expect(() =>
      parseGestaoOwnerConsent({
        connectionId: tokenId,
        perfil: "gestao",
        personaId: null,
        grants: [],
      }),
    ).toThrow();
  });

  it("agentIds vazio é zero agentes, nunca any", () => {
    const consent = gestaoOwnerConsentFromSelection({
      connectionId: tokenId,
      grantId,
      accountRef: tokenId,
      revision: 1,
      selection: {
        accountLinkIds: [],
        actions: ["listar_meus_agentes"],
        agentIds: [],
      },
    });
    expect(consent.selectedGrantIds).toEqual([grantId]);
    expect(consent.grants[0]?.agentIds).toEqual([]);
    expect(consent.grants[0]?.actions).toEqual(["consultar"]);
  });

  it("resumos revogados ou sem ações de catálogo não concedem", () => {
    const now = new Date("2026-12-22T22:00:00.000-04:00");
    const consent = gestaoOwnerConsentFromTokenSummaries(
      tokenId,
      [
        {
          tokenId,
          name: "vivo",
          authorizationVersion: 2,
          expiresAt: "2027-01-22T22:00:00.000Z",
          revokedAt: null,
          actions: ["listar_solicitacoes_recebidas"],
          agentIds: [agentA],
        },
        {
          tokenId: randomUUID(),
          name: "revogado",
          authorizationVersion: 1,
          expiresAt: null,
          revokedAt: now.toISOString(),
          actions: ["preparar_decisao_de_acesso"],
          agentIds: [agentA],
        },
      ],
      now,
    );
    expect(consent.selectedGrantIds).toEqual([gestaoCeilingGrantId(tokenId, 2)]);
    expect(consent.grants).toHaveLength(1);
    expect(consent.grants[0]?.agentIds).toEqual([agentA]);
    expect(gestaoOwnerCredentialLooksLikeJwt("eyJhbGciOiJub25lIn0.e30.e30")).toBe(true);
    expect(gestaoOwnerCredentialLooksLikeJwt("mgv1_notajwt")).toBe(false);
  });
});
