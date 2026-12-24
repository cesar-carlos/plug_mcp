import type { Express, NextFunction, Request, Response } from "express";
import type { GestaoCoverageReport } from "../../domain/persona-v2/gestao/cobertura.js";
import type { GestaoCapabilityRow } from "../../domain/persona-v2/gestao/cobertura.js";
import type { GestaoUpdateReturnReport } from "../../domain/persona-v2/gestao/cobertura.js";
import type { GestaoErrorCode } from "../../domain/persona-v2/gestao/erros.js";

const GESTAO_UNAVAILABLE: GestaoErrorCode = "GESTAO_UNAVAILABLE";

export interface GestaoI03HttpDeps {
  readonly publicBaseUrl: string;
  readonly port: 5408;
  readonly coverage: GestaoCoverageReport;
  readonly capabilities: readonly GestaoCapabilityRow[];
  readonly updateReturn: GestaoUpdateReturnReport;
}

const json = (res: Response, status: number, body: unknown): void => {
  res.status(status).json(body);
};

export const registerGestaoI03Routes = (app: Express, deps: GestaoI03HttpDeps): void => {
  app.get("/api/i03/health", (_req, res) => {
    json(res, 200, {
      isolated: true,
      task: "I03",
      port: deps.port,
      origin: new URL(deps.publicBaseUrl).origin,
      managementRoutesMounted: false,
      mcpGestaoMounted: false,
      firstFunctionalDelivery: false,
      integralAcceptance: false,
      productionNoop: true,
      pinIntact: true,
      h066Closed: false,
    });
  });

  app.get("/api/i03/cobertura", (_req, res) => {
    json(res, 200, deps.coverage);
  });

  app.get("/api/i03/capacidades", (_req, res) => {
    json(res, 200, {
      isolated: true,
      liveRestAdapter: false,
      items: deps.capabilities,
    });
  });

  app.get("/api/i03/atualizacao-retorno", (_req, res) => {
    json(res, 200, deps.updateReturn);
  });

  app.post("/api/i03/sql-livre", (_req, res) => {
    json(res, 403, {
      code: "GESTAO_FORBIDDEN",
      httpStatus: 403,
      retry: false,
      reason: "SQL livre recusado. I03 não inventa adaptador nem despacha SQL.",
    });
  });
};

export const gestaoI03ErrorHandler = (
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void => {
  if (res.headersSent) {
    next(error);
    return;
  }
  json(res, 503, {
    code: GESTAO_UNAVAILABLE,
    httpStatus: 503,
    retry: false,
  });
};
