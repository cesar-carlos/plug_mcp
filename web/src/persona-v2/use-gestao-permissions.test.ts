import { effectScope, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { issuanceExpiresAt } from "./access-workspace";
import { ConsoleRequestError } from "./model";
import { GESTAO_PERMISSION_EXAMPLES } from "./gestao-permissions-examples";
import { useGestaoPermissions, type GestaoPermissionClient } from "./use-gestao-permissions";
import type { GestaoActorRole, GestaoTokenWriteBody } from "./gestao-permissions";

function memoryGestaoPermissionClient(): GestaoPermissionClient {
  let issued = 0;
  return {
    initialGrants: GESTAO_PERMISSION_EXAMPLES.byBinding.grants,
    initialConnections: GESTAO_PERMISSION_EXAMPLES.connections,
    issue(): Promise<{ tokenId: string; secret: string }> {
      issued += 1;
      return Promise.resolve({
        tokenId: `token-gestao-${issued}`,
        secret: `secret-once-${issued}`,
      });
    },
    rotate(tokenId): Promise<{ tokenId: string; secret: string; version: number }> {
      issued += 1;
      return Promise.resolve({ tokenId, secret: `secret-rotated-${issued}`, version: issued });
    },
    inspect(tokenId): Promise<{ tokenId: string; name: string }> {
      return Promise.resolve({ tokenId, name: "Token de gestão" });
    },
    revokeConnection(): Promise<void> {
      return Promise.resolve();
    },
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

function setup(
  client: GestaoPermissionClient = memoryGestaoPermissionClient(),
  actor: GestaoActorRole = "client",
  clock: () => number = () => Date.parse("2026-12-22T21:00:00.000Z"),
) {
  const scope = effectScope();
  const profile = ref<"cliente" | "gestao">("cliente");
  const role = ref(actor);
  const sessionKey = ref("persona-a");
  const api = scope.run(() =>
    useGestaoPermissions(client, async (action) => action(), profile, role, sessionKey, clock),
  );
  if (!api) {
    throw new Error("composable");
  }
  return { ...api, profile, role, sessionKey, scope, clock };
}

describe("useGestaoPermissions", () => {
  it("não inventa vínculos nem conexões quando o servidor não oferece opções", () => {
    const { state, scope } = setup({
      ...memoryGestaoPermissionClient(),
      initialConnections: [],
      initialGrants: [],
    });
    expect(state.connections).toEqual([]);
    expect(state.drafts).toEqual([]);
    scope.stop();
  });
  it("não envia poder quando o Admin não marca conta", async () => {
    const now = Date.parse("2026-12-22T21:00:00.000Z");
    const issue = vi.fn(async (_body: GestaoTokenWriteBody) => ({
      tokenId: "token-admin",
      secret: "secret-once-admin",
    }));
    const {
      state,
      canSubmit,
      issue: submit,
      role,
      scope,
    } = setup({ ...memoryGestaoPermissionClient(), issue }, "admin", () => now);
    expect(role.value).toBe("admin");
    expect(state.drafts.every((draft) => !draft.selected)).toBe(true);
    await submit();
    expect(canSubmit.value).toBe(true);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(issue.mock.calls[0]?.[0]).toEqual({
      name: "",
      expiresAt: issuanceExpiresAt(false, 30, now),
      grants: [],
    });
    expect(state.secret.secret).toBe("secret-once-admin");
    expect(state.secret.revealed).toBe(false);
    scope.stop();
  });

  it("envia o prazo do formulário e recusa ação fora do teto ofertado", async () => {
    const now = Date.parse("2026-12-22T21:00:00.000Z");
    const issue = vi.fn(async (_body: GestaoTokenWriteBody) => ({
      tokenId: "token-prazo",
      secret: "secret-prazo",
    }));
    const {
      state,
      toggleAccount,
      toggleAction,
      offered,
      issue: submit,
      scope,
    } = setup({ ...memoryGestaoPermissionClient(), issue }, "client", () => now);
    const matriz = offered.value[0];
    toggleAccount(matriz?.grantId ?? "", true);
    toggleAction(matriz?.grantId ?? "", "preparar_decisao", true);
    state.tokenDays = 7;
    state.tokenNoExpiry = false;
    await submit();
    expect(issue.mock.calls[0]?.[0]).toEqual({
      name: "",
      expiresAt: issuanceExpiresAt(false, 7, now),
      grants: [
        {
          accountRef: matriz?.accountRef,
          revision: matriz?.revision,
          actions: ["consultar", "primeiro_pedido_novo_id"],
          agentIds: [],
          newIds: true,
        },
      ],
    });
    state.tokenNoExpiry = true;
    await submit();
    expect(issue.mock.calls[1]?.[0]?.expiresAt).toBeNull();
    scope.stop();
  });

  it("usa o run recebido na escrita", async () => {
    const order: string[] = [];
    const run = vi.fn(async (action: () => Promise<void>) => {
      order.push("run");
      await action();
      order.push("done");
    });
    const issue = vi.fn(async () => {
      order.push("issue");
      return { tokenId: "token-run", secret: "secret-run" };
    });
    const scope = effectScope();
    const profile = ref<"cliente" | "gestao">("cliente");
    const role = ref<GestaoActorRole>("client");
    const sessionKey = ref("persona-a");
    const api = scope.run(() =>
      useGestaoPermissions(
        { ...memoryGestaoPermissionClient(), issue },
        run,
        profile,
        role,
        sessionKey,
        () => Date.parse("2026-12-22T21:00:00.000Z"),
      ),
    );
    await api?.issue();
    expect(order).toEqual(["run", "issue", "done"]);
    scope.stop();
  });

  it("descarta emissão em voo ao trocar sessão", async () => {
    const pending = deferred<{ tokenId: string; secret: string }>();
    const issue = vi.fn(async () => pending.promise);
    const {
      state,
      sessionKey,
      issue: submit,
      scope,
    } = setup({
      ...memoryGestaoPermissionClient(),
      issue,
    });
    const running = submit();
    sessionKey.value = "persona-b";
    pending.resolve({ tokenId: "stale", secret: "leaked" });
    await running;
    expect(state.secret.secret).toBeNull();
    expect(state.tokenId).toBe("");
    scope.stop();
  });

  it("após resposta perdida exige conferir e não devolve o segredo", async () => {
    const client: GestaoPermissionClient = {
      ...memoryGestaoPermissionClient(),
      async issue() {
        throw new ConsoleRequestError("timeout", "RESPONSE_UNCONFIRMED", 503);
      },
    };
    const { state, issue, inspectLost, canSubmit, scope } = setup(client);
    await issue();
    expect(state.secret.lost).toBe(true);
    expect(state.secret.secret).toBeNull();
    expect(canSubmit.value).toBe(false);
    await inspectLost();
    expect(state.secret.blockedUntilInspect).toBe(false);
    expect(state.secret.secret).toBeNull();
    scope.stop();
  });

  it("revoga uma conexão de gestão sem alterar a outra", async () => {
    const { state, revokeConnection, scope } = setup();
    const other = state.connections[1]?.connectionId;
    await revokeConnection(GESTAO_PERMISSION_EXAMPLES.connections[0]?.connectionId ?? "");
    expect(state.connections[0]?.status).toBe("revogada");
    expect(state.connections.find((row) => row.connectionId === other)?.status).toBe("vigente");
    scope.stop();
  });
});
