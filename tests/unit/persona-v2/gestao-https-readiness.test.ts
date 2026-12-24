import { describe, expect, it } from "vitest";
import {
  checkGestaoHttps,
  parseGestaoHttpsArgs,
  type GestaoHttpsDependencies,
} from "../../../scripts/homologation/gestao-https.js";
import { GESTAO_OAUTH_SCOPE } from "../../../src/application/persona-v2/gestao-catalog.js";

const origin = "https://mcp.se7esistemassinop.com.br";
const args = [`--public-base-url=${origin}`, "--stage=discovery"];
const issuer = `${origin}/oauth/gestao`;

const fixture = () => ({
  resource: {
    resource: `${origin}/mcp/gestao/chatgpt`,
    authorization_servers: [issuer],
    scopes_supported: [GESTAO_OAUTH_SCOPE],
    bearer_methods_supported: ["header"],
  },
  authorization: {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    revocation_endpoint: `${issuer}/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [GESTAO_OAUTH_SCOPE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  },
  persona: {
    issuer: origin,
    scopes_supported: ["se7e:persona"],
  },
});

const endpoint =
  (data = fixture()): GestaoHttpsDependencies["endpoint"] =>
  async (url, method = "GET") => {
    if (url.pathname === "/.well-known/oauth-authorization-server/oauth/gestao") {
      expect(method).toBe("GET");
      return { status: 200, headers: {}, body: data.authorization };
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return { status: 200, headers: {}, body: data.persona };
    }
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource/mcp/gestao")) {
      return { status: 200, headers: {}, body: data.resource };
    }
    if (method !== "POST") return { status: 405, headers: { allow: "POST" }, body: {} };
    return {
      status: 401,
      headers: {
        "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/gestao/chatgpt"`,
      },
      body: {},
    };
  };

describe("homologação HTTPS da gestão sem sobrepor a persona", () => {
  it("exige destino autorizado e não mistura o emissor da persona", () => {
    expect(parseGestaoHttpsArgs(args).origin).toBe(origin);
    expect(() => parseGestaoHttpsArgs([...args, "--stage=pilot"])).toThrow();
    expect(() =>
      parseGestaoHttpsArgs(["--stage=discovery", "--public-base-url=https://other.example.test"]),
    ).toThrow();
  });

  it("discovery aprovado não certifica conexão nem produção", async () => {
    const report = await checkGestaoHttps(parseGestaoHttpsArgs(args), { endpoint: endpoint() });
    expect(report.exitCode).toBe(0);
    expect(report.generation).toBe("gestao");
    expect(report.chatGptConnection).toBe("not_verified");
    expect(report.productionReleased).toBe(false);
    expect(report.checks.map((item) => item.code)).toEqual([
      "discovery.resource",
      "discovery.authorization",
      "discovery.persona-unmixed",
      "endpoint.challenge",
    ]);
  });

  it.each(["scope", "issuer", "overlay", "challenge"])(
    "recusa contrato divergente: %s",
    async (field) => {
      const data = fixture();
      if (field === "scope") data.resource.scopes_supported = ["se7e:persona"];
      if (field === "issuer") data.authorization.issuer = origin;
      if (field === "overlay") data.persona.scopes_supported = [GESTAO_OAUTH_SCOPE];
      const io: GestaoHttpsDependencies["endpoint"] =
        field === "challenge"
          ? async (url, method = "GET") => {
              const base = await endpoint(data)(url, method);
              if (method === "POST") {
                return {
                  ...base,
                  headers: {
                    "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp/chatgpt"`,
                  },
                };
              }
              return base;
            }
          : endpoint(data);
      expect((await checkGestaoHttps(parseGestaoHttpsArgs(args), { endpoint: io })).exitCode).toBe(
        1,
      );
    },
  );
});
