// Linked Roles per student: their Discord tokens (table discord_oauth, encrypted) and the
// metadata pushed with them. Everything for one Discord account runs in turn (one queue per
// account): Discord's refresh tokens work once, and an unlink must never be overtaken by a push
// that brings the roles back.
import { eq } from "drizzle-orm";
import { Routes } from "discord.js";
import { db, schema } from "../../db";
import { decrypt, encrypt } from "../../lib/crypto";
import { displayName } from "../../middleware";
import { clientIdFromToken, getDiscordConfig } from "../config";
import { recordError } from "../events";
import { metadataFor } from "./metadata";
import { discordApi, revokeToken, tokenRequest, type TokenSet } from "./oauth";

export const PLATFORM_NAME = "Windesheim Readers";
export type PushResult = "pushed" | "unchanged" | "dropped" | "none";
export type RolePayload = NonNullable<(typeof schema.discordOauth.$inferSelect)["lastPushed"]>;

/** Refresh an access token this long before it expires. */
const REFRESH_EARLY_MS = 60_000;
/** XP comes in bursts (a quiz, a battle): one push a minute after the first change. */
const PUSH_DELAY_MS = 60_000;

/** The application: the configured id, else the one inside the bot token. */
export function appId() {
  const c = getDiscordConfig();
  return c.clientId ?? (c.token ? clientIdFromToken(c.token) : undefined);
}

// ---------- one queue per Discord account ----------

const queues = new Map<string, Promise<unknown>>();
function serial<T>(discordUserId: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(discordUserId) ?? Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  queues.set(discordUserId, tail);
  void tail.then(() => {
    if (queues.get(discordUserId) === tail) queues.delete(discordUserId);
  });
  return run;
}

// ---------- rows ----------

const rowOf = (discordUserId: string) => db.select().from(schema.discordOauth).where(eq(schema.discordOauth.discordUserId, discordUserId)).get() ?? null;
type Row = NonNullable<ReturnType<typeof rowOf>>;
const forget = (discordUserId: string) => db.delete(schema.discordOauth).where(eq(schema.discordOauth.discordUserId, discordUserId)).run();
const tokenColumns = (t: TokenSet, now = Date.now()) => ({
  accessToken: encrypt(t.access_token),
  refreshToken: encrypt(t.refresh_token),
  expiresAt: new Date(now + t.expires_in * 1000),
  scope: t.scope,
  updatedAt: new Date(now),
});

/** This Discord account has roles on, for this site user. */
export const rolesOn = (discordUserId: string, userId: string) => rowOf(discordUserId)?.userId === userId;

/** What a student's connection shows in Discord. Discord wants the values as strings. */
function payloadFor(userId: string): RolePayload | null {
  const u = db.select().from(schema.user).where(eq(schema.user.id, userId)).get();
  if (!u) return null;
  const m = metadataFor(userId);
  return {
    platform_name: PLATFORM_NAME,
    // The site name only for students on the leaderboard, as on the bot's public boards.
    ...(u.showOnLeaderboard ? { platform_username: displayName(u).slice(0, 100) } : {}),
    metadata: { level: String(m.level), xp: String(m.xp), streak: String(m.streak), badges: String(m.badges), student: String(m.student) },
  };
}

/**
 * A usable access token, refreshed first when it (nearly) expired. null when the grant is gone:
 * Discord says so (`invalid_grant`: revoked, or the student removed the app), or the tokens can't
 * be read any more (APP_SECRET changed). The row is deleted then. Anything else throws and keeps
 * the row for a later push: Discord down, or `invalid_client` (our client secret is wrong or was
 * just reset), which is not the student's doing.
 */
async function accessToken(row: Row, force = false): Promise<string | null> {
  let access: string;
  let refresh: string;
  try {
    access = decrypt(row.accessToken);
    refresh = decrypt(row.refreshToken);
  } catch {
    forget(row.discordUserId);
    return null;
  }
  if (!force && row.expiresAt.getTime() > Date.now() + REFRESH_EARLY_MS) return access;
  const res = await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
  if (!res.ok) {
    if (res.error === "invalid_grant") {
      forget(row.discordUserId);
      return null;
    }
    throw new Error(`Discord token refresh failed (${[res.status || "unreachable", res.error].filter(Boolean).join(" ")})`);
  }
  db.update(schema.discordOauth).set(tokenColumns(res.tokens)).where(eq(schema.discordOauth.discordUserId, row.discordUserId)).run();
  return res.tokens.access_token;
}

const putConnection = (app: string, access: string, body: unknown) =>
  discordApi(Routes.userApplicationRoleConnection(app), { method: "PUT", auth: `Bearer ${access}`, json: body });

async function pushNow(discordUserId: string): Promise<PushResult> {
  const row = rowOf(discordUserId);
  if (!row) return "none";
  // Unlinked meanwhile, or linked to someone else now: the roles go.
  const link = db.select({ userId: schema.discordLink.userId }).from(schema.discordLink).where(eq(schema.discordLink.discordUserId, discordUserId)).get();
  const payload = link?.userId === row.userId ? payloadFor(row.userId) : null;
  if (!payload) {
    await dropNow(discordUserId);
    return "dropped";
  }
  if (row.lastPushed && JSON.stringify(row.lastPushed) === JSON.stringify(payload)) return "unchanged";
  const app = appId();
  if (!app) throw new Error("No Discord application id");
  let access = await accessToken(row);
  if (!access) return "dropped";
  let res = await putConnection(app, access, payload);
  if (res?.status === 401) {
    // Revoked, or expired before its time: a refresh decides.
    const again = rowOf(discordUserId);
    access = again && (await accessToken(again, true));
    if (!access) return "dropped";
    res = await putConnection(app, access, payload);
  }
  if (!res?.ok) throw new Error(`Discord role push failed (${res?.status ?? "unreachable"})`);
  db.update(schema.discordOauth).set({ lastPushed: payload, updatedAt: new Date() }).where(eq(schema.discordOauth.discordUserId, discordUserId)).run();
  return "pushed";
}

/**
 * Empty metadata (Discord takes the roles away), revoke the grant, forget the tokens. Best effort:
 * what fails is logged, and the tokens are forgotten anyway (we keep none of someone who unlinked).
 */
async function dropNow(discordUserId: string) {
  const row = rowOf(discordUserId);
  if (!row) return;
  try {
    const app = appId();
    const access = await accessToken(row);
    if (access && app) {
      const res = await putConnection(app, access, { metadata: {} });
      // A 401: the student already removed the app in Discord, so there is nothing left to clear.
      if (!res || (!res.ok && res.status !== 401)) recordError("roles drop", new Error(`Discord role clear failed (${res?.status ?? "unreachable"})`));
    }
    // A refresh above replaced the tokens.
    const current = rowOf(discordUserId);
    if (current && !(await revokeToken(decrypt(current.refreshToken), "refresh_token"))) recordError("roles drop", new Error("Discord token revoke failed"));
  } catch (err) {
    recordError("roles drop", err);
  } finally {
    forget(discordUserId);
  }
}

/** Push this account's metadata now, unless it's what Discord already has. */
export function pushRoles(discordUserId: string): Promise<PushResult> {
  return serial(discordUserId, () => pushNow(discordUserId));
}

/** Unlinked: the roles drop, the grant is revoked and the tokens are forgotten. */
export function dropRoles(discordUserId: string): Promise<void> {
  return serial(discordUserId, () => dropNow(discordUserId));
}

/** After the OAuth callback: keep the new tokens (encrypted) and push right away. */
export function connectRoles(discordUserId: string, userId: string, t: TokenSet): Promise<PushResult> {
  return serial(discordUserId, async () => {
    // Push even when nothing changed: the student may have removed the connection in Discord.
    const values = { userId, ...tokenColumns(t), lastPushed: null };
    db.insert(schema.discordOauth)
      .values({ discordUserId, ...values })
      .onConflictDoUpdate({ target: schema.discordOauth.discordUserId, set: values })
      .run();
    return pushNow(discordUserId);
  });
}

// ---------- keeping it fresh ----------

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Push this account a minute from now (several changes in that minute: one push). */
export function pushLater(discordUserId: string) {
  if (timers.has(discordUserId)) return;
  const t = setTimeout(() => {
    timers.delete(discordUserId);
    pushRoles(discordUserId).catch((err) => recordError("roles push", err));
  }, PUSH_DELAY_MS);
  t.unref?.();
  timers.set(discordUserId, t);
}

/** The onXpChanged listener: only students with roles on have anything to push. */
export function pushSoon(userId: string) {
  const rows = db.select({ id: schema.discordOauth.discordUserId }).from(schema.discordOauth).where(eq(schema.discordOauth.userId, userId)).all();
  for (const r of rows) pushLater(r.id);
}

/** Every connection in turn (gentle on Discord's rate limits); one failure doesn't stop the rest. */
export async function pushAll() {
  const rows = db.select({ id: schema.discordOauth.discordUserId }).from(schema.discordOauth).all();
  for (const r of rows) await pushRoles(r.id).catch((err) => recordError("roles push", err));
}
