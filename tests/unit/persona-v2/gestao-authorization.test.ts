import { describe, expect, it } from "vitest";
import {
  assertGestaoDelegation,
  gestaoActionsFromAdministrative,
  gestaoPermissionsContainedBy,
  intersectGestaoAuthorization,
  type GestaoVinculoAuthorization,
} from "../../../src/domain/persona-v2/gestao-authorization.js";
import { parsePermissions } from "../../../src/domain/persona-v2/permissions-schema.js";
import {
  parseGestaoConsentSelection,
  type GestaoConsentSelection,
} from "../../../src/domain/persona-v2/gestao-persistence.js";
import { PersonaV2Error } from "../../../src/domain/persona-v2/model.js";

const now = new Date("2026-12-22T12:00:00Z");
const later = new Date("2026-12-23T12:00:00Z");
const matriz = "22222222-2222-4222-8222-222222222221";
const sul = "22222222-2222-4222-8222-222222222222";
const norte = "22222222-2222-4222-8222-222222222223";
const agentSul = "33333333-3333-4333-8333-333333333331";
const agentNovo = "33333333-3333-4333-8333-333333333332";

const entry = (
  accountLinkId: string,
  rest: Partial<GestaoVinculoAuthorization> = {},
): GestaoVinculoAuthorization => ({
  accountLinkId,
  accountLinkVersion: 1,
  hubOrigin: "https://hub.fixture.test",
  hubClientId: accountLinkId,
  actions: [],
  agentIds: [],
  newAgentIds: "none",
  expiresAt: null,
  ...rest,
});

describe("V03 interseção por vínculo", () => {
  const token = [
    entry(matriz, { actions: ["consultar", "solicitar"], newAgentIds: "allowed" }),
    entry(sul, { actions: ["consultar", "solicitar"], agentIds: [agentSul] }),
    entry(norte, { actions: ["consultar"] }),
  ];

  it("omite conta, recusa ID fora da lista da Sul e não mistura escopos", () => {
    const consent = [
      entry(sul, { actions: ["consultar", "solicitar"], agentIds: [agentSul, agentNovo] }),
      entry(norte, { actions: ["consultar", "solicitar"] }),
    ];
    const effective = intersectGestaoAuthorization(token, consent, now);
    expect(effective.map((item) => item.accountLinkId)).toEqual([sul, norte]);
    const sulGrant = effective.find((item) => item.accountLinkId === sul);
    expect(sulGrant?.actions).toEqual(["consultar", "solicitar"]);
    expect(sulGrant?.agentIds).toEqual([agentSul]);
    expect(sulGrant?.newAgentIds).toBe("none");
    const norteGrant = effective.find((item) => item.accountLinkId === norte);
    expect(norteGrant?.actions).toEqual(["consultar"]);
    expect(effective.some((item) => item.accountLinkId === matriz)).toBe(false);
  });

  it("campo omitido no consentimento OAuth zera o poder", () => {
    expect(intersectGestaoAuthorization(token, [], now)).toEqual([]);
  });

  it("Bearer sem OAuth conserva o token ∩ vínculos ativos", () => {
    const effective = intersectGestaoAuthorization(token, null, now);
    expect(effective).toHaveLength(3);
  });

  it("recusa entradas duplicadas no mesmo vínculo", () => {
    expect(() =>
      intersectGestaoAuthorization(
        [entry(sul, { actions: ["consultar"] }), entry(sul, { actions: ["solicitar"] })],
        null,
        now,
      ),
    ).toThrow(PersonaV2Error);
  });
});

describe("delegação por vínculo", () => {
  const parent = [
    entry(matriz, {
      actions: ["consultar", "solicitar"],
      newAgentIds: "allowed",
      expiresAt: later,
    }),
    entry(sul, { actions: ["consultar"] }),
  ];

  it("filhos não ampliam ação, agente, IDs novos nem prazo", () => {
    const child = [entry(matriz, { actions: ["consultar"], expiresAt: now })];
    expect(gestaoPermissionsContainedBy(child, parent)).toBe(true);
    expect(() => assertGestaoDelegation(child, child, parent)).not.toThrow();
    expect(
      gestaoPermissionsContainedBy(
        [entry(matriz, { actions: ["consultar", "solicitar"], agentIds: [agentSul] })],
        parent,
      ),
    ).toBe(false);
    expect(
      gestaoPermissionsContainedBy(
        [entry(matriz, { actions: ["consultar"], newAgentIds: "allowed", expiresAt: later })],
        parent,
      ),
    ).toBe(true);
    expect(
      gestaoPermissionsContainedBy(
        [entry(sul, { actions: ["consultar"], newAgentIds: "allowed" })],
        parent,
      ),
    ).toBe(false);
    expect(gestaoPermissionsContainedBy([entry(norte, { actions: ["consultar"] })], parent)).toBe(
      false,
    );
  });

  it("gerenciar_tokens não habilita gestão de conta", () => {
    expect(gestaoActionsFromAdministrative(["gerenciar_tokens", "gerenciar_fontes"])).toEqual([]);
  });
});

describe("V23 leitores antigo e novo", () => {
  const previous = {
    sourceIds: [],
    skills: [],
    externalOperationIds: [],
    administrative: [] as const,
  };

  it("JSON estrito de permissões recusa campo de gestão e omissão não concede", () => {
    expect(parsePermissions(previous)).toEqual(previous);
    expect(() =>
      parsePermissions({ ...previous, management: [{ accountLinkId: matriz }] }),
    ).toThrow();
    expect(() => parsePermissions({ ...previous, gestao: true })).toThrow();
  });

  it("consentimento v1 achatado e v2 por entrada; omissão é conjunto vazio", () => {
    expect(parseGestaoConsentSelection(undefined)).toEqual({ entries: [] });
    expect(parseGestaoConsentSelection({ accountLinkIds: [], actions: [], agentIds: [] })).toEqual({
      entries: [],
    });
    expect(
      parseGestaoConsentSelection({
        accountLinkIds: [],
        actions: ["listar_meus_agentes", "preparar_decisao_de_acesso"],
        agentIds: [],
      }).entries,
    ).toEqual([]);
    const v1 = parseGestaoConsentSelection({
      accountLinkIds: [sul],
      actions: ["consultar", "solicitar_ids_novos"],
      agentIds: [agentSul],
    });
    expect(v1.entries).toEqual([
      {
        accountLinkId: sul,
        accountLinkVersion: 1,
        actions: ["consultar"],
        agentIds: [agentSul],
        newAgentIds: "allowed",
      },
    ]);
    const v2: GestaoConsentSelection = parseGestaoConsentSelection({
      entries: [
        {
          accountLinkId: matriz,
          accountLinkVersion: 2,
          actions: ["reenviar"],
          agentIds: [],
          newAgentIds: "none",
        },
      ],
    });
    expect(v2.entries[0]?.actions).toEqual(["reenviar"]);
  });
});
