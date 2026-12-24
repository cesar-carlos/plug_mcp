import { describe, expect, it } from "vitest";
import { TOKEN_JSON_BYTES } from "../../../src/domain/persona-v2/admin-request-limits";
import { GESTAO_PERMISSION_EXAMPLES } from "./gestao-permissions-examples";
import {
  GESTAO_PERMISSION_PATHS,
  PERMISSION_SURFACE_COPY,
  W03_GESTAO_PERMISSIONS_MOUNT,
  W03_PERSONA_PERMISSIONS_MOUNT,
  canSubmitPermissionWrite,
  draftsFromOffered,
  effectiveScopes,
  emptySecretState,
  gestaoTokenRequestSize,
  gestaoTokenWriteBody,
  grantsForWrite,
  hideSecret,
  initialSelectedGrantIds,
  inspectAfterLostSecret,
  markLostSecret,
  mixesBindings,
  newGrantRestoresRevoked,
  offeredActions,
  presentIssuedSecret,
  revokeOneConnection,
  scopesFromDrafts,
  selectedGrantIdsFromForm,
  toggleGroupSelection,
} from "./gestao-permissions";

const labels = GESTAO_PERMISSION_EXAMPLES.labels;
const offered = GESTAO_PERMISSION_EXAMPLES.byBinding.grants;

describe("W03 permissões de gestão", () => {
  it("distingue autorizar conta, emitir token e conceder fontes", () => {
    expect(PERMISSION_SURFACE_COPY.authorize_account.title).toBe("Autorizar conta");
    expect(PERMISSION_SURFACE_COPY.issue_token.title).toBe("Emitir token");
    expect(PERMISSION_SURFACE_COPY.grant_sources.title).toContain("fontes");
    expect(W03_PERSONA_PERMISSIONS_MOUNT).toBe("gestao-permissions-mount");
    expect(W03_GESTAO_PERMISSIONS_MOUNT).toBe("gestao-management-permissions-mount");
    expect(GESTAO_PERMISSION_PATHS.gestaoTokens).toBe("/api/gestao/tokens");
  });

  it("começa sem contas selecionadas, inclusive para Admin", () => {
    expect(initialSelectedGrantIds("admin")).toEqual([]);
    expect(initialSelectedGrantIds("client")).toEqual([]);
    expect(draftsFromOffered(offered, labels).every((draft) => !draft.selected)).toBe(true);
  });

  it("trata campo omitido e conta desmarcada como zero poder", () => {
    expect(selectedGrantIdsFromForm(offered, undefined)).toEqual([]);
    expect(selectedGrantIdsFromForm(offered, [])).toEqual([]);
    const scopes = scopesFromDrafts(draftsFromOffered(offered, labels));
    expect(scopes.every((scope) => scope.empty)).toBe(true);
  });

  it("isola Matriz, Sul e Norte: ID novo, IDs escolhidos e só acompanhar", () => {
    let drafts = draftsFromOffered(offered, labels);
    const matriz = offered[0];
    const sul = offered[1];
    const norte = offered[2];
    expect(matriz?.newIds).toBe(true);
    expect(sul?.agentIds).toEqual(["44444444-4444-4444-8444-444444444444"]);
    expect(norte?.actions).toEqual(["consultar"]);
    drafts = toggleGroupSelection(drafts, matriz?.grantId ?? "", true, matriz);
    drafts = toggleGroupSelection(drafts, sul?.grantId ?? "", true, sul);
    const preview = scopesFromDrafts(drafts);
    expect(preview[0]?.newIds).toBe(true);
    expect(preview[1]?.agentIds).toEqual(sul?.agentIds);
    expect(preview[2]?.empty).toBe(true);
    expect(
      mixesBindings(matriz?.accountRef ?? "", sul?.accountRef ?? "", sul?.accountRef ?? ""),
    ).toBe(true);
  });

  it("intersecta token e consentimento; seleção vazia zera a conta", () => {
    const token = GESTAO_PERMISSION_EXAMPLES.byBinding;
    const reduced = GESTAO_PERMISSION_EXAMPLES.emptySelection;
    const full = effectiveScopes(token.grants, token, labels);
    const empty = effectiveScopes(token.grants, reduced, labels);
    expect(full[0]?.empty).toBe(false);
    expect(empty.every((scope) => scope.empty)).toBe(true);
  });

  it("preserva titular sem persona e não restaura grant revogado em outra instância", () => {
    const owner = GESTAO_PERMISSION_EXAMPLES.ownerWithoutPersona;
    expect(owner.personaId).toBeNull();
    expect(owner.perfil).toBe("gestao");
    expect(GESTAO_PERMISSION_EXAMPLES.revokedOtherInstance.grants).toEqual([]);
    expect(
      newGrantRestoresRevoked(
        GESTAO_PERMISSION_EXAMPLES.byBinding.grants[0]?.grantId ?? "old",
        "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
      ),
    ).toBe(false);
  });

  it("revoga só a conexão escolhida", () => {
    const next = revokeOneConnection(
      GESTAO_PERMISSION_EXAMPLES.connections,
      "ccccccc1-cccc-4ccc-8ccc-ccccccccccc1",
    );
    expect(next[0]?.status).toBe("revogada");
    expect(next[1]?.status).toBe("vigente");
  });

  it("mostra o segredo uma vez e bloqueia escrita após resposta perdida", () => {
    const issued = presentIssuedSecret("token-1", "secret-once");
    expect(issued.secret).toBe("secret-once");
    expect(issued.revealed).toBe(false);
    expect(hideSecret(issued).secret).toBe("secret-once");
    expect(hideSecret(issued).revealed).toBe(false);
    const lost = markLostSecret(issued, "token-1");
    expect(lost.secret).toBeNull();
    expect(lost.blockedUntilInspect).toBe(true);
    expect(canSubmitPermissionWrite(lost, { exceeded: false })).toBe(false);
    const inspected = inspectAfterLostSecret(lost);
    expect(inspected.secret).toBeNull();
    expect(inspected.lost).toBe(false);
    expect(inspected.blockedUntilInspect).toBe(false);
    expect(canSubmitPermissionWrite(inspected, { exceeded: false })).toBe(true);
    expect(canSubmitPermissionWrite(emptySecretState(), { exceeded: true })).toBe(false);
  });

  it("bloqueia envio acima de 1 MiB e preserva o corpo local", () => {
    const drafts = toggleGroupSelection(
      draftsFromOffered(offered, labels),
      offered[0]?.grantId ?? "",
      true,
      offered[0],
    );
    const small = gestaoTokenWriteBody("ok", null, drafts, offered);
    expect(gestaoTokenRequestSize(small).exceeded).toBe(false);
    const huge = { ...small, name: "a".repeat(TOKEN_JSON_BYTES) };
    const size = gestaoTokenRequestSize(huge);
    expect(size.exceeded).toBe(true);
    expect(size.nearLimit).toBe(true);
    expect(size.message).toContain("1 MiB");
    expect(huge.grants).toEqual(small.grants);
  });

  it("recorta ações e agentes ao teto ofertado, sem preparar_decisao extra", () => {
    const matriz = offered[0];
    expect(matriz).toBeDefined();
    expect(offeredActions(matriz)).not.toContain("preparar_decisao");
    let drafts = toggleGroupSelection(
      draftsFromOffered(offered, labels),
      matriz?.grantId ?? "",
      true,
      matriz,
    );
    drafts = drafts.map((draft) =>
      draft.grantId === matriz?.grantId
        ? {
            ...draft,
            actions: [...draft.actions, "preparar_decisao"],
            agentIds: ["44444444-4444-4444-8444-444444444444"],
          }
        : draft,
    );
    const body = gestaoTokenWriteBody("ok", "2027-01-22T22:00:00.000Z", drafts, offered);
    expect(body.expiresAt).toBe("2027-01-22T22:00:00.000Z");
    expect(body.grants).toEqual([
      {
        accountRef: matriz?.accountRef,
        revision: matriz?.revision,
        actions: ["consultar", "primeiro_pedido_novo_id"],
        agentIds: [],
        newIds: true,
      },
    ]);
    expect(grantsForWrite(drafts, offered)[0]?.actions).not.toContain("preparar_decisao");
  });
});
