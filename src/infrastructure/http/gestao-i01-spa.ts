import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";

const consoleRootFromModule = (): string =>
  fileURLToPath(new URL("../../../web/dist/", import.meta.url));

/**
 * Serves the Vue console on isolated I01/I02 (5288). Production compose-persona-v2
 * does not call this. `/app/setup/:code` must be registered first.
 */
export function registerIsolatedGestaoSpa(
  app: Express,
  consoleRoot = consoleRootFromModule(),
): void {
  app.use("/app", (req, res, next) => {
    if (
      req.path === "/setup" ||
      req.path.startsWith("/setup/") ||
      req.path === "/setup-client.js"
    ) {
      next();
      return;
    }
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    next();
  });
  app.use(
    "/app/assets",
    express.static(path.join(consoleRoot, "assets"), { index: false, fallthrough: false }),
  );
  for (const asset of [
    "favicon.ico",
    "apple-touch-icon.png",
    "icon-192.png",
    "icon-512.png",
    "icon-192-maskable.png",
    "icon-512-maskable.png",
    "persona-v2.webmanifest",
  ]) {
    app.get(`/app/${asset}`, (_req, res) => {
      if (asset.endsWith(".webmanifest")) {
        res.type("application/manifest+json");
      }
      res.sendFile(path.join(consoleRoot, asset));
    });
  }
  const sendIndex = (_req: express.Request, res: express.Response): void => {
    const index = path.join(consoleRoot, "persona-v2.html");
    if (!existsSync(index)) {
      res
        .status(503)
        .type("text/plain; charset=utf-8")
        .send("Console indisponível. Execute npm run web:build.");
      return;
    }
    res.sendFile(index);
  };
  app.get(["/app", "/app/"], sendIndex);
  app.get(/^\/app(?:\/.*)?$/, (req, res, next) => {
    if (req.path.startsWith("/app/api") || req.path.startsWith("/app/setup")) {
      next();
      return;
    }
    sendIndex(req, res);
  });
}
