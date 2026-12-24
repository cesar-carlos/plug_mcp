import type { LocationQuery } from "vue-router";
import { describe, it, expect } from "vitest";
import { readOwnerReview } from "./owner-review";
import { validReduction } from "../owner-token-reduction";
describe("preparação delegada", () => {
  const requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const query = { requestId, expectedRevision: "2", review: "ref_X" };
  it("só reconhece um contexto de revisão completo e sem ambiguidade", () => {
    expect(readOwnerReview({})).toBeNull();
    expect(readOwnerReview(query)).toEqual({ ...query, kind: "ready", expectedRevision: 2 });
    const invalid: LocationQuery[] = [
      { requestId: "../../outro" },
      { expectedRevision: "0" },
      { expectedRevision: "1e2" },
      { expectedRevision: "9007199254740993" },
      { review: ["one", "two"] },
      { review: "#" },
      { review: "x".repeat(2049) },
      { decision: "approve" },
    ];
    for (const change of invalid) {
      expect(readOwnerReview({ ...query, ...change })).toEqual({ kind: "invalid" });
    }
  });
  it("reduzir escopo não pode deixar a preparação sem a listagem de pedidos", () => {
    const read = "listar_solicitacoes_recebidas";
    const prepare = "preparar_decisao_de_acesso";
    const agentIds = [requestId];
    const token = {
      tokenId: requestId,
      name: "A",
      authorizationVersion: 1,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      revokedAt: null,
      actions: [read, prepare],
      agentIds,
    };
    expect(validReduction(token, { actions: [prepare], agentIds })).toBe(false);
    expect(validReduction(token, { actions: [read], agentIds })).toBe(true);
  });
});
