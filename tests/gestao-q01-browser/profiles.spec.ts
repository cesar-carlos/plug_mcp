import { test, expect } from "@playwright/test";
import { GESTAO_Q01_PORTS } from "../helpers/gestao-q01/resources.js";

const postgres = Boolean(process.env.PERSONA_V2_TEST_DATABASE_URL);

test.describe("Q01 browser profiles", () => {
  test.skip(!postgres, "PERSONA_V2_TEST_DATABASE_URL ausente neste worktree");

  test("serves the Q01 MCP origin, not the default persona port 5188", async ({ request }) => {
    const response = await request.get("/");
    expect(response.status()).toBeLessThan(500);
    expect(new URL(response.url()).port).toBe(String(GESTAO_Q01_PORTS.mcp));
  });
});
