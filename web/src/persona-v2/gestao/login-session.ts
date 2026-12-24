import type { GestaoSession, LoginProfile } from "./types";

export function sessionFromLoginResponse(
  session: GestaoSession,
  profile: LoginProfile,
): GestaoSession {
  return {
    ...session,
    actor: {
      ...session.actor,
      kind: session.actor.kind || (profile === "management" ? "user" : "client"),
    },
  };
}
