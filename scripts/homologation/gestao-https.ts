import { z } from "zod";
import { readPublicOAuthEndpoint } from "../../src/infrastructure/oauth/public-https-check.js";
import { CimdClient } from "../../src/infrastructure/oauth/cimd-client.js";
import {
  GESTAO_AUTHORIZATION_METADATA_PATH,
  GESTAO_OAUTH_ISSUER_PATH,
  GESTAO_OAUTH_MCP_PATH,
  GESTAO_OAUTH_SCOPE,
  GESTAO_RESOURCE_METADATA_PATH,
} from "../../src/application/persona-v2/gestao-catalog.js";

export interface GestaoHttpsInput {
  origin: string;
  stage: "discovery";
}

export const parseGestaoHttpsArgs = (args: readonly string[]): GestaoHttpsInput => {
  const values = new Map<string, string>();
  for (const arg of args) {
    const match = /^--(public-base-url|stage)=(.+)$/.exec(arg);
    if (!match || values.has(match[1]!)) {
      throw new Error("arguments.invalid");
    }
    values.set(match[1]!, match[2]!);
  }
  const origin = values.get("public-base-url") ?? "";
  if (
    ![
      "https://homolog-mcp.se7esistemassinop.com.br",
      "https://mcp.se7esistemassinop.com.br",
    ].includes(origin)
  ) {
    throw new Error("homologation.origin.invalid");
  }
  if (values.get("stage") !== "discovery") {
    throw new Error("arguments.invalid");
  }
  return { origin, stage: "discovery" };
};

export interface GestaoHttpsDependencies {
  endpoint: typeof readPublicOAuthEndpoint;
  client: (clientId: string, redirectUri: string) => Promise<void>;
}

export const checkGestaoHttps = async (
  input: GestaoHttpsInput,
  overrides: Partial<GestaoHttpsDependencies> = {},
): Promise<{
  generation: "gestao";
  checkedAt: string;
  stage: "discovery";
  checks: { code: string; status: "ok" | "fail" }[];
  exitCode: 0 | 1;
  chatGptConnection: "not_verified";
  infrastructureIsolation: "not_verified";
  productionReleased: false;
}> => {
  const io: GestaoHttpsDependencies = {
    endpoint: readPublicOAuthEndpoint,
    client: (id, redirect) => new CimdClient({ [id]: [redirect] }).validate(id, redirect),
    ...overrides,
  };
  const checks: { code: string; status: "ok" | "fail" }[] = [];
  const check = async (code: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
      checks.push({ code, status: "ok" });
    } catch {
      checks.push({ code, status: "fail" });
    }
  };
  const scope = z.tuple([z.literal(GESTAO_OAUTH_SCOPE)]);
  const issuer = `${input.origin}${GESTAO_OAUTH_ISSUER_PATH}`;
  await check("discovery.resource", async () => {
    const response = await io.endpoint(new URL(GESTAO_RESOURCE_METADATA_PATH, input.origin));
    z.literal(200).parse(response.status);
    z.object({
      resource: z.literal(`${input.origin}${GESTAO_OAUTH_MCP_PATH}`),
      authorization_servers: z.tuple([z.literal(issuer)]),
      scopes_supported: scope,
      bearer_methods_supported: z.tuple([z.literal("header")]),
    }).parse(response.body);
  });
  await check("discovery.authorization", async () => {
    const response = await io.endpoint(new URL(GESTAO_AUTHORIZATION_METADATA_PATH, input.origin));
    z.literal(200).parse(response.status);
    const metadata = z
      .object({
        issuer: z.literal(issuer),
        authorization_endpoint: z.literal(`${issuer}/authorize`),
        token_endpoint: z.literal(`${issuer}/token`),
        revocation_endpoint: z.literal(`${issuer}/revoke`),
        response_types_supported: z.tuple([z.literal("code")]),
        grant_types_supported: z.tuple([
          z.literal("authorization_code"),
          z.literal("refresh_token"),
        ]),
        token_endpoint_auth_methods_supported: z.tuple([z.literal("none")]),
        code_challenge_methods_supported: z.tuple([z.literal("S256")]),
        scopes_supported: scope,
        client_id_metadata_document_supported: z.literal(true),
        authorization_response_iss_parameter_supported: z.literal(true),
      })
      .passthrough()
      .parse(response.body);
    for (const unsupported of [
      "registration_endpoint",
      "jwks_uri",
      "userinfo_endpoint",
      "id_token_signing_alg_values_supported",
    ]) {
      if (unsupported in metadata) {
        throw new Error("discovery.unsupported");
      }
    }
  });
  await check("discovery.persona-unmixed", async () => {
    const response = await io.endpoint(
      new URL("/.well-known/oauth-authorization-server", input.origin),
    );
    z.literal(200).parse(response.status);
    const body = z
      .object({ issuer: z.string(), scopes_supported: z.array(z.string()) })
      .parse(response.body);
    if (body.issuer === issuer || body.scopes_supported.includes(GESTAO_OAUTH_SCOPE)) {
      throw new Error("discovery.overlay");
    }
  });
  await check("endpoint.challenge", async () => {
    const response = await io.endpoint(new URL(GESTAO_OAUTH_MCP_PATH, input.origin), "POST");
    z.literal(401).parse(response.status);
    const challenge = response.headers["www-authenticate"];
    if (
      typeof challenge !== "string" ||
      !challenge.startsWith("Bearer ") ||
      !challenge.includes(`resource_metadata="${input.origin}${GESTAO_RESOURCE_METADATA_PATH}"`) ||
      challenge.includes("/mcp/chatgpt") ||
      challenge.includes('error="invalid_token"')
    ) {
      throw new Error("challenge.invalid");
    }
  });
  return {
    generation: "gestao",
    checkedAt: new Date().toISOString(),
    stage: "discovery",
    checks,
    exitCode: checks.some((c) => c.status === "fail") ? 1 : 0,
    chatGptConnection: "not_verified",
    infrastructureIsolation: "not_verified",
    productionReleased: false,
  };
};
