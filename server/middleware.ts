import { createMiddleware } from "hono/factory";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { auth, type SessionUser } from "./auth";
import { db, schema } from "./db";
import { env } from "./env";

export type AppEnv = { Variables: { user: SessionUser } };

/** When this process last wrote user.lastSeenAt per user: at most one write an hour per user. */
const seenWrites = new Map<string, number>();
const SEEN_EVERY = 60 * 60_000;

/** Remembers that this user was here, to the hour (admin "Laatst actief" and the 12-month inactivity cleanup). */
export function markSeen(userId: string, now = Date.now()) {
  if (now - (seenWrites.get(userId) ?? 0) < SEEN_EVERY) return;
  try {
    db.update(schema.user)
      .set({ lastSeenAt: new Date(now) })
      .where(and(eq(schema.user.id, userId), or(isNull(schema.user.lastSeenAt), lt(schema.user.lastSeenAt, new Date(now - SEEN_EVERY)))))
      .run();
  } catch (err) {
    // Bookkeeping only: never fail the request over it; the next request tries again.
    console.error("[seen] could not record a visit", err);
    return;
  }
  if (seenWrites.size > 50_000) seenWrites.clear();
  seenWrites.set(userId, now);
}

/** Forgets the write throttle (tests, and a deleted account). */
export function forgetSeen(userId?: string) {
  if (userId) seenWrites.delete(userId);
  else seenWrites.clear();
}

export async function userFromHeaders(headers: Headers): Promise<SessionUser | null> {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  const u = session.user as SessionUser;
  markSeen(u.id);
  // Keep ADMIN_EMAILS authoritative: promote on the fly.
  if (u.role !== "admin" && env.adminEmails.includes(u.email.toLowerCase())) {
    await db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, u.id));
    u.role = "admin";
  }
  return u;
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const u = await userFromHeaders(c.req.raw.headers);
  if (!u) return c.json({ error: "UNAUTHORIZED" }, 401);
  c.set("user", u);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get("user")?.role !== "admin") return c.json({ error: "FORBIDDEN" }, 403);
  await next();
});

export function displayName(u: { nickname: string | null; name: string; email: string }) {
  return u.nickname?.trim() || u.name.split(/[ .]/)[0] || u.email.split("@")[0]!;
}
