import { deepStrictEqual, equal } from "node:assert/strict";
import type { PersonaEvaluationSession } from "./persona-v2-evaluator.js";

export default {
  async openSession(
    id: string,
    candidate: { mcp: string; hub: string; agent: string },
  ): Promise<PersonaEvaluationSession> {
    deepStrictEqual(candidate, { mcp: "1".repeat(40), hub: "2".repeat(40), agent: "3".repeat(40) });
    // Mutation of the transport's copy must not affect later cases or the report.
    candidate.mcp = "4".repeat(40);
    return {
      instructions: "fixture-private-instructions",
      tools: [{ name: "consultar_dados", description: "leitura", inputSchema: {} }],
      async callTool(name, args) {
        equal(id, "sales");
        equal(name, "consultar_dados");
        deepStrictEqual(args, { item: "fixture-private-filter" });
        return {
          content: { total: "10.00" },
          evidence: {
            status: "complete",
            sources: ["fixture-private-source"],
            publications: ["fixture-private-publication"],
          },
        };
      },
      close: async () => undefined,
    };
  },
};
