import { describe, expect, it } from "vitest";
import {
  eligibleAccounts,
  emptyScope,
  grantLimit,
  validateScope,
  type Link,
  type PersonaToken,
} from "./persona-grants";
import type { SessionAccount } from "./types";
const now = Date.UTC(2026, 0, 1);
const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const token: PersonaToken = { id: "token", version: 1, expiresAt: null, grants: [], name: "IA" };
const deadline = new Date(now + 3600000).toISOString();
describe("permissões por conta e por token de persona", () => {
  it("exige seleção explícita, consulta, prazo limitado pelo token e escopo sem duplicação", () => {
    expect(validateScope(emptyScope(), token, now).error).toBeTruthy();
    const draft = emptyScope();
    draft.actions = ["consultar", "solicitar_ids_novos"];
    draft.selected = [first];
    draft.deadline = deadline;
    expect(validateScope(draft, token, now).error).toBeTruthy();
    draft.actions.push("solicitar");
    draft.manual = first.toUpperCase();
    expect(validateScope(draft, token, now).error).toBeTruthy();
    draft.manual = second;
    expect(validateScope(draft, token, now).value).toEqual({
      actions: draft.actions,
      agentIds: [first, second],
      expiresAt: deadline,
    });
    expect(
      validateScope(draft, { ...token, expiresAt: new Date(now + 1).toISOString() }, now).error,
    ).toBeTruthy();
    for (const input of [
      "",
      "invalid",
      new Date(now).toISOString(),
      new Date(grantLimit(token, now) + 1).toISOString(),
    ]) {
      expect(validateScope({ ...draft, deadline: input }, token, now).error).toBeTruthy();
    }
    for (const manual of [
      "?",
      Array.from({ length: 100 }, (_, i) => second.slice(0, -3) + String(i).padStart(3, "0")).join(
        "\n",
      ),
    ]) {
      expect(validateScope({ ...draft, manual }, token, now).error).toBeTruthy();
    }
  });
  it("distingue contas sem sessão, já autorizadas e liberadas em outro token", () => {
    const links: Link[] = ["one", "two", "three", "four"].map((id) => ({
      id,
      hubClientId: id,
      status: "active",
      version: 2,
    }));
    const accounts: SessionAccount[] = ["one", "two", "three"].map((id) => ({
      clientId: id,
      accountRef: "ref-" + id,
      displayName: id,
      role: "additional",
      status: id === "three" ? "blocked" : "active",
    }));
    const grant = {
      id: first,
      accountLinkId: "one",
      agentIds: [second],
      actions: ["consultar"],
      expiresAt: deadline,
    };
    expect(
      eligibleAccounts(links, accounts, { ...token, grants: [grant] }).map(
        (item) => item.account.accountRef,
      ),
    ).toEqual(["ref-two"]);
    expect(eligibleAccounts(links, accounts, token).map((item) => item.account.accountRef)).toEqual(
      ["ref-one", "ref-two"],
    );
    const grants = Array.from({ length: 10 }, (_, i) => ({
      ...grant,
      id: String(i),
      accountLinkId: "other-" + i,
    }));
    expect(eligibleAccounts(links, accounts, { ...token, grants })).toEqual([]);
    expect(eligibleAccounts(links, accounts, { ...token, grants: grants.slice(1) })).toHaveLength(
      2,
    );
  });
});

it("F07 exige escolha explícita de definição e não envia chaves quando a capacidade é desmarcada", () => {
  const draft = emptyScope();
  draft.deadline = deadline;
  draft.actions = ["consultar", "preparar_acao"];
  draft.selected = [first];
  expect(validateScope(draft, token, now).error).toBeTruthy();
  draft.actionKeys = ["a".repeat(64)];
  expect(validateScope(draft, token, now).value?.actionKeys).toEqual(draft.actionKeys);
  draft.actions = ["consultar"];
  expect(validateScope(draft, token, now).value).not.toHaveProperty("actionKeys");
});
