import { ManagementGrantService } from "../application/persona-v2/gestao/grant-service.js";
import {
  MemoryGestaoGrantStore,
  MemoryGestaoPrincipalStore,
} from "../infrastructure/persistence/memory/memory-gestao-grants.js";
import type { GestaoRegistrationHooks } from "./gestao-registration.js";

/**
 * Production compose never mounts gestão HTTP or MCP tools.
 * Isolated I01/Q01 (5288) may pass m02/m03/m04/m05/m06/t01/t02/i01Isolated.
 * `t01PersonaTools` stays unset here; createGestaoI01App injects fixture origins.
 */
export const PRODUCTION_GESTAO_HOOKS: GestaoRegistrationHooks = {};

/**
 * `container.managementGrantService` starts with an empty MCP origin set.
 * Issue/authorize refuse until P00 injects registered origins.
 */
export const createProductionManagementGrantService = (): ManagementGrantService =>
  new ManagementGrantService(
    new MemoryGestaoGrantStore(),
    new MemoryGestaoPrincipalStore(),
    new Set(),
  );
