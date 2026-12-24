import type { Express } from "express";
import { GESTAO_MODULOS } from "../domain/persona-v2/gestao/modulos.js";
import { GESTAO_MCP_ROTAS } from "../application/persona-v2/gestao/rotas.js";

export interface GestaoRegistrationHooks {
  /** M01 registers persistence adapters. Production compose does not. */
  readonly m01Persistence?: () => void;
  /** M02 mounts /api/gestao and additional Client accounts. Production does not. */
  readonly m02SessionTransport?: (app: Express) => void;
  /** M03 mounts console access-request routes. Isolated I01 only until I02/P00. */
  readonly m03AccessConsole?: (app: Express) => void;
  /** M04 mounts source preview and commit routes. Isolated I01 only. */
  readonly m04FonteCadastro?: (app: Express) => void;
  /** M05 persona `{ entries }` HTTP. Isolated compose only. */
  readonly m05PersonaVinculos?: (app: Express) => void;
  /** M05/M06 credential, OAuth and token HTTP. Isolated compose only. */
  readonly m06CredentialSurface?: (app: Express) => void;
  /** Q01 registers cross-service coverage. */
  readonly q01Coverage?: () => void;
  /** T01 persona MCP tools. Never set on PRODUCTION_GESTAO_HOOKS. */
  readonly t01PersonaTools?: () => void;
  /** T02 owner MCP HTTP. Isolated compose only; tool never decides. */
  readonly t02OwnerTools?: (app: Express) => void;
  /** I01 isolated compose only. Production compose-persona-v2 never sets this. */
  readonly f01CadastroPublico?: (app: Express) => void;
  readonly f02AcessoManutencao?: (app: Express) => void;
  readonly f03Catalogo?: (app: Express) => void;
  readonly f04Diagnostico?: (app: Express) => void;
  readonly f05Dispositivos?: (app: Express) => void;
  readonly f06Eventos?: (app: Express) => void;
  readonly f07Acoes?: (app: Express) => void;
  readonly f08Sql?: (app: Express) => void;
  readonly f09Admin?: (app: Express) => void;
  readonly f10Instalacao?: (app: Express) => void;
  readonly i03Coverage?: (app: Express) => void;
  readonly i01Isolated?: (app: Express) => void;
}

/**
 * Composition slot for wave-1 modules. Calling with empty hooks is a no-op.
 * Production compose-persona-v2 only passes PRODUCTION_GESTAO_HOOKS (empty).
 * Isolated I01/Q01 (port 5288) may mount console, fonte, credentials, persona tools
 * and owner tools. Never mounts /management/*.
 */
export const registerGestaoModules = (app: Express, hooks: GestaoRegistrationHooks = {}): void => {
  void app;
  hooks.m01Persistence?.();
  hooks.m02SessionTransport?.(app);
  hooks.m03AccessConsole?.(app);
  hooks.m04FonteCadastro?.(app);
  hooks.m05PersonaVinculos?.(app);
  hooks.m06CredentialSurface?.(app);
  hooks.t01PersonaTools?.();
  hooks.t02OwnerTools?.(app);
  hooks.q01Coverage?.();
  hooks.f01CadastroPublico?.(app);
  hooks.f02AcessoManutencao?.(app);
  hooks.f03Catalogo?.(app);
  hooks.f04Diagnostico?.(app);
  hooks.f05Dispositivos?.(app);
  hooks.f06Eventos?.(app);
  hooks.f07Acoes?.(app);
  hooks.f08Sql?.(app);
  hooks.f09Admin?.(app);
  hooks.f10Instalacao?.(app);
  hooks.i03Coverage?.(app);
  hooks.i01Isolated?.(app);
};

export const gestaoRegistrationManifest = (): {
  modules: typeof GESTAO_MODULOS;
  routes: typeof GESTAO_MCP_ROTAS;
  mountedByP00: false;
} => ({
  modules: GESTAO_MODULOS,
  routes: GESTAO_MCP_ROTAS,
  mountedByP00: false,
});
