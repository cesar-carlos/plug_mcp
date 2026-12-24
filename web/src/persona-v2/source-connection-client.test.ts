import { describe, expect, it, vi } from "vitest";
import { ConsoleRequestError } from "./model";
import {
  createSourceConnectionClient,
  parseSourceAttempt,
  verifyBodyFromContext,
} from "./source-connection-client";
import { SOURCE_CONNECTION_CODES, SOURCE_CONNECTION_PATHS } from "./source-connection";
import {
  frozenPreview,
  frozenSulContext,
  frozenVendasSource,
  SOURCE_CONNECTION_EXAMPLE_IDS,
} from "./source-connection-examples";
import { emptyConnectionDraft, emptyHolderCredentials } from "./source-connection";

describe("cliente HTTP estreito de cadastro de fonte", () => {
  it("monta o pedido de prévia sem copiar o token do vínculo do hub", () => {
    const credentials = emptyHolderCredentials();
    credentials.email = "sul@example.test";
    credentials.password = "segredo";
    credentials.clientToken = "token-tecnico";
    const body = verifyBodyFromContext(
      frozenSulContext,
      SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved,
      { ...emptyConnectionDraft(), name: "Vendas", purpose: "Uso" },
      credentials,
      "source_holder",
    );
    expect(body.agentId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.vendasAgent);
    expect(body.expectedClientId).toBe(SOURCE_CONNECTION_EXAMPLE_IDS.sulClient);
    expect(body.email).toBe("sul@example.test");
    expect(body).not.toHaveProperty("hubClientToken");
    expect(() =>
      verifyBodyFromContext(
        frozenSulContext,
        "x",
        emptyConnectionDraft(),
        credentials,
        "source_holder",
      ),
    ).not.toThrow();
  });

  it("recusa corpo com token do vínculo do hub", async () => {
    const api = vi.fn();
    const client = createSourceConnectionClient(api);
    await expect(
      client.verify(frozenSulContext.personaId, {
        attemptId: "a",
        accountRef: "r",
        expectedClientId: frozenSulContext.expectedClientId,
        agentId: frozenSulContext.agentId,
        name: "Vendas",
        purpose: "Uso",
        environment: "produção",
        dialect: "mssql",
        email: "sul@example.test",
        password: "x",
        clientToken: "t",
        sessionKind: "source_holder",
        hubClientToken: "vinculo",
      } as never),
    ).rejects.toThrow("O token do vínculo no hub não entra no cadastro da fonte.");
    expect(api).not.toHaveBeenCalled();
  });

  it("consulta a tentativa pelo caminho proposto e interpreta resposta perdida", async () => {
    const api = async <T>(url: string, _body?: unknown): Promise<T> => {
      expect(url).toBe(
        SOURCE_CONNECTION_PATHS.attempt(
          frozenSulContext.personaId,
          SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
        ),
      );
      return {
        attemptId: SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
        status: "saved",
        sourceId: frozenVendasSource.id,
        fonte: frozenVendasSource,
      } as T;
    };
    const client = createSourceConnectionClient(api);
    const record = await client.readAttempt(
      frozenSulContext.personaId,
      SOURCE_CONNECTION_EXAMPLE_IDS.attemptLost,
    );
    expect(record.status).toBe("saved");
    expect(record.fonte?.id).toBe(frozenVendasSource.id);
  });

  it("mapeia perda de resposta no commit para Conferir resultado", async () => {
    const api = async <T>(_url: string, _body?: unknown): Promise<T> => {
      throw new ConsoleRequestError("timeout", "RESPONSE_UNCONFIRMED", 0);
    };
    const client = createSourceConnectionClient(api);
    await expect(
      client.commit(frozenSulContext.personaId, {
        attemptId: "a",
        previewRef: "p",
        expectedRevision: "r",
        confirmed: true,
      }),
    ).rejects.toMatchObject({ code: SOURCE_CONNECTION_CODES.unconfirmed });
  });

  it("lê prévia congelada", () => {
    const preview = frozenPreview(SOURCE_CONNECTION_EXAMPLE_IDS.attemptApproved);
    const parsed = parseSourceAttempt({
      attemptId: preview.attemptId,
      status: "preview",
      previewRef: preview.previewRef,
      revision: preview.revision,
      expiresAt: preview.expiresAt,
      summary: preview.summary,
      similar: preview.similar,
    });
    expect(parsed.preview?.summary.database).toBe("vendas_sul");
  });
});
