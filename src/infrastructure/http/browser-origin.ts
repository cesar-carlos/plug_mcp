import type { Request, Response, NextFunction } from "express";

export function browserOriginAllowed(req: Request, origin: string): boolean {
  if (req.get("host") !== new URL(origin).host) return false;
  const requestOrigin = req.get("origin");
  // Browsers omit Origin on same-origin GET. Cookie and CSRF remain mandatory.
  const browserRead =
    req.method === "GET" && !requestOrigin && req.get("sec-fetch-site") === "same-origin";
  return requestOrigin === origin || browserRead;
}

export function rejectUnlessBrowserOrigin(
  origin: string,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    if (!browserOriginAllowed(req, origin)) {
      res.status(403).json({ error: { code: "ORIGIN_DENIED" } });
      return;
    }
    next();
  };
}
