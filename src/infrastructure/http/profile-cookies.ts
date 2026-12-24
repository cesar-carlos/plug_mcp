import type { CookieOptions, Response } from "express";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;

export function profileCookieName(profile: "admin" | "gestao", secure: boolean): string {
  if (profile === "admin") return secure ? "__Host-persona_admin" : "persona_admin";
  return secure ? "__Host-persona_gestao" : "persona_gestao";
}

export function profileCookieOptions(secure: boolean, maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: maxAgeMs,
  };
}

export function readOpaqueSessionId(cookieHeader: string | undefined, cookieName: string): string {
  const pairs = cookieHeader?.split(";").map((part) => part.trim()) ?? [];
  const values = pairs.filter((part) => part.startsWith(`${cookieName}=`));
  if (values.length !== 1) {
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão ausente.");
  }
  const id = values[0]!.slice(cookieName.length + 1);
  if (!SESSION_ID.test(id)) {
    throw new PersonaV2Error("AUTHORIZATION_DENIED", "Sessão inválida.");
  }
  return id;
}

export function setProfileCookie(
  res: Response,
  cookieName: string,
  sessionId: string,
  options: CookieOptions,
): void {
  res.cookie(cookieName, sessionId, options);
}

export function clearProfileCookie(res: Response, cookieName: string, secure: boolean): void {
  res.clearCookie(cookieName, profileCookieOptions(secure, 0));
}
