import { createServer, type Server } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createGestaoI02Fixture,
  loadGestaoI02HubFixture,
  GESTAO_I01_PERSONA_ID,
  type GestaoI02HubFixture,
} from "./app.js";
import { GESTAO_I02_PORTS } from "./resources.js";
import { spawnGestaoI02Hub, type GestaoI02HubProcess } from "./spawn-hub.js";

export const GESTAO_I02_PLAYWRIGHT_FIXTURE = "test-results/gestao-i02/playwright-fixture.json";

export interface GestaoI02PlaywrightFixture {
  readonly password: string;
  readonly filialSulEmail: string;
  readonly matrizEmail: string;
  readonly agentOwnerEmail: string;
  readonly cadastroManagerEmail: string;
  readonly vendasOwnedId: string;
  readonly tetoAgentId: string;
  readonly matrizClientId: string;
  readonly filialSulClientId: string;
  readonly personaId: string;
}

export interface GestaoI02Harness {
  readonly hub: GestaoI02HubProcess;
  readonly fixture: GestaoI02HubFixture;
  close(): Promise<void>;
}

export const startGestaoI02Harness = async (): Promise<GestaoI02Harness> => {
  const hub = await spawnGestaoI02Hub();
  const fixture = await loadGestaoI02HubFixture(hub.origin);
  const composed = createGestaoI02Fixture({ hubOrigin: hub.origin, fixture });
  const server: Server = createServer(composed.runtime.app);
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(GESTAO_I02_PORTS.mcp, "127.0.0.1", () => resolveListen());
  });
  const publicFixture: GestaoI02PlaywrightFixture = {
    password: fixture.password,
    filialSulEmail: fixture.filialSul.email,
    matrizEmail: fixture.matriz.email,
    agentOwnerEmail: fixture.agentOwner.email,
    cadastroManagerEmail: fixture.cadastroManager.email,
    vendasOwnedId: fixture.vendasOwnedId,
    tetoAgentId: fixture.tetoAgentId,
    matrizClientId: fixture.matriz.clientId,
    filialSulClientId: fixture.filialSul.clientId,
    personaId: GESTAO_I01_PERSONA_ID,
  };
  mkdirSync(resolve("test-results/gestao-i02"), { recursive: true });
  writeFileSync(
    resolve(GESTAO_I02_PLAYWRIGHT_FIXTURE),
    `${JSON.stringify(publicFixture, null, 2)}\n`,
  );
  return {
    hub,
    fixture,
    close: async () => {
      await new Promise<void>((resolveClose, reject) => {
        server.close((error) => (error ? reject(error) : resolveClose()));
      });
      await hub.close();
    },
  };
};
