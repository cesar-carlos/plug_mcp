import { it, expect, vi } from "vitest";
import { ref } from "vue";
import { ContextRequests, type Publication } from "./model";
import { useConsoleQuery } from "./use-console-query";

it.each([1, 2, 3])(
  "F08 descarta a resposta atrasada na etapa %i mesmo após restaurar o token",
  async (step) => {
    const context = new ContextRequests();
    const token = ref("token");
    const publication = {
      id: "p",
      hash: "h",
      package: { sourceId: "s", training: { parameters: [] } },
    } as unknown as Publication;
    const model = useConsoleQuery(
      context,
      (fn) => fn(),
      token,
      ref("owner"),
      ref(true),
      ref({ skill: publication }),
      ref(""),
    );
    model.querySkill.value = "skill";
    const replies = [
      { id: "owner" },
      [{ id: "skill", publicationId: "p", hash: "h" }],
      { rows: [{ private: true }] },
    ];
    let calls = 0;
    const json = vi.spyOn(context, "json").mockImplementation(async () => {
      const value = replies[calls++];
      if (calls === step) {
        token.value = "outro";
        token.value = "token";
      }
      return { result: { content: [{ text: JSON.stringify(value) }] } };
    });
    await model.query();
    expect(json).toHaveBeenCalledTimes(step);
    expect(model.result.value).toBeUndefined();
  },
);

it("F08 envia o cancelamento uma vez por execução individual, sem aguardar a consulta terminar", async () => {
  const context = new ContextRequests();
  const publication = {
    id: "p",
    hash: "h",
    package: { sourceId: "s", training: { parameters: [] } },
  } as unknown as Publication;
  const model = useConsoleQuery(
    context,
    (fn) => fn(),
    ref("token"),
    ref("owner"),
    ref(true),
    ref({ skill: publication }),
    ref(""),
  );
  model.querySkill.value = "skill";
  model.allowCancellation.value = true;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const replies = [
    { id: "owner" },
    [{ id: "skill", publicationId: "p", hash: "h" }],
    { consultaId: "only" },
    { rows: [] },
    { estado: "confirmado_pelo_agente" },
  ];
  const calls: { name: string; arguments: unknown }[] = [];
  vi.spyOn(context, "json").mockImplementation(async (_path, options) => {
    const { params } = JSON.parse(typeof options?.body === "string" ? options.body : "") as {
      params: { name: string; arguments: unknown };
    };
    calls.push(params);
    const value = replies[calls.length - 1];
    if (params.name === "consultar_dados") await gate;
    return { result: { content: [{ text: JSON.stringify(value) }] } };
  });
  const run = model.query();
  try {
    await vi.waitFor(() => expect(model.canCancel.value).toBe(true));
    await Promise.all([model.cancelQuery(), model.cancelQuery()]);
    expect(calls[3]?.arguments).toMatchObject({ consultaId: "only" });
    expect(calls.slice(4)).toEqual([
      { name: "cancelar_consulta", arguments: { consultaId: "only", confirmar: true } },
    ]);
    expect(model.cancellationStatus.value).toContain("confirmou");
    expect(model.canCancel.value).toBe(false);
  } finally {
    release();
    await run;
  }
});
