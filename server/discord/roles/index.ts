// Linked Roles: server admins make roles like "Level 5+" that Discord grants and removes by
// itself, from metadata this app pushes per student. The same OAuth flow links a Discord account
// in one click from the site.
//   metadata.ts  the five records and a student's values
//   oauth.ts     the state cookie, the authorize URL, Discord's token endpoints
//   push.ts      tokens per student, push and drop, the per-account queue
//   index.ts     app setup at bot start, status for the site, the callback's work, timers
import { count } from "drizzle-orm";
import { Routes, type APIApplication } from "discord.js";
import { db, schema } from "../../db";
import { onXpChanged } from "../../lib/game";
import { dayKey, startOfDay } from "../../lib/time";
import { getDiscordConfig, getSync, setSync } from "../config";
import { logEvent, recordError } from "../events";
import { identify, linkDiscordAccount } from "../identity";
import { announceLinked } from "../handlers/misc";
import { locOf } from "../i18n";
import { metadataHash, ROLE_METADATA } from "./metadata";
import { discordApi, fetchMe, redirectUri, tokenRequest, verificationUrl } from "./oauth";
import { appId, connectRoles, pushAll, pushLater, pushSoon } from "./push";

export { metadataFor } from "./metadata";
export { authorizeUrl, claimState, newState, sameState, signState, verifyState, STATE_COOKIE, STATE_TTL_MS, type OAuthIntent } from "./oauth";
export { dropRoles, pushRoles, pushSoon, rolesOn } from "./push";

// ---------- the application at Discord ----------

/** What Discord has for this application; null until read (bot start, admin page). */
let app: { verificationUrl: string | null; redirectUris: string[] } | null = null;
/** When Discord was last asked, whatever the answer. */
let appAskedAt = 0;
const remember = (a: Partial<APIApplication> | null) => {
  if (a) app = { verificationUrl: a.role_connections_verification_url ?? null, redirectUris: a.redirect_uris ?? [] };
};

/** GET /applications/@me (bot token). null when read (or there's no bot token), else why not. */
async function readApp(timeoutMs?: number): Promise<string | null> {
  appAskedAt = Date.now();
  const token = getDiscordConfig().token;
  if (!token) {
    app = null;
    return null;
  }
  const res = await discordApi(Routes.currentApplication(), { auth: `Bot ${token}`, timeoutMs });
  if (!res?.ok) return res ? String(res.status) : "unreachable";
  const body = (await res.json().catch(() => null)) as APIApplication | null;
  if (!body) return "unreadable";
  remember(body);
  return null;
}

/**
 * The verification URL and the redirects the owner added, from Discord. `maxAgeMs`: not when
 * Discord was asked that recently (a failed try included), for the admin page, which polls.
 * True when they're known.
 */
export async function refreshAppInfo(timeoutMs?: number, maxAgeMs = 0): Promise<boolean> {
  if (maxAgeMs > 0 && Date.now() - appAskedAt < maxAgeMs) return app !== null;
  const unread = await readApp(timeoutMs);
  if (unread) recordError("linked roles", new Error(`reading the application failed (${unread})`));
  return unread === null && app !== null;
}

/** A setup round that couldn't finish (Discord down) is tried again this much later, until it does. */
const SYNC_RETRY_MS = 10 * 60_000;
let retry: ReturnType<typeof setTimeout> | null = null;
let retryApp: string | null = null;

/**
 * At bot start: read the application, register the metadata (only when it changed) and point the
 * verification URL at the site (only when it differs). What fails is logged and the whole round is
 * tried again in 10 minutes (one timer, however often the bot reconnects), so one-click linking
 * doesn't silently stay off.
 */
export async function syncRoles(application: string) {
  retryApp = application;
  let done = false;
  try {
    done = await syncOnce(application);
  } finally {
    if (done) stopRetry();
    else retrySync();
  }
}

/** One setup round. False when something has to be tried again. */
async function syncOnce(application: string): Promise<boolean> {
  const token = getDiscordConfig().token;
  if (!token) return true;
  const auth = `Bot ${token}`;
  let done = true;
  const unread = await readApp();
  if (unread) {
    recordError("linked roles", new Error(`reading the application failed (${unread})`));
    done = false;
  }
  const hash = metadataHash(application);
  if (getSync<string>("roles-meta") !== hash) {
    const res = await discordApi(Routes.applicationRoleConnectionMetadata(application), { method: "PUT", auth, json: ROLE_METADATA });
    if (res?.ok) {
      setSync("roles-meta", hash);
      console.log("[discord] registered the Linked Roles metadata");
    } else {
      recordError("linked roles", new Error(`metadata registration failed (${res?.status ?? "unreachable"})`));
      done = false;
    }
  }
  const want = verificationUrl();
  if (!unread && app && app.verificationUrl !== want) {
    const res = await discordApi(Routes.currentApplication(), { method: "PATCH", auth, json: { role_connections_verification_url: want } });
    if (res?.ok) remember((await res.json().catch(() => null)) as APIApplication | null);
    else {
      recordError("linked roles", new Error(`verification URL update failed (${res?.status ?? "unreachable"})`));
      done = false;
    }
  }
  return done;
}

function retrySync() {
  if (retry) return;
  retry = setTimeout(() => {
    retry = null;
    if (!retryApp) return;
    syncOnce(retryApp)
      .then((done) => {
        if (!done) retrySync();
      })
      .catch((err) => {
        recordError("linked roles", err);
        retrySync();
      });
  }, SYNC_RETRY_MS);
  retry.unref?.();
}

function stopRetry() {
  if (retry) clearTimeout(retry);
  retry = null;
}

export interface RolesStatus {
  metadata: boolean;
  verificationUrl: string | null;
  expectedVerificationUrl: string;
  redirectUri: string;
  redirectRegistered: boolean;
  /** Students with roles on. */
  connected: number;
}

export function rolesStatus(): RolesStatus {
  const id = appId();
  const redirect = redirectUri();
  return {
    metadata: !!id && getSync<string>("roles-meta") === metadataHash(id),
    verificationUrl: app?.verificationUrl ?? null,
    expectedVerificationUrl: verificationUrl(),
    redirectUri: redirect,
    redirectRegistered: !!app?.redirectUris.includes(redirect),
    connected: db.select({ n: count() }).from(schema.discordOauth).get()?.n ?? 0,
  };
}

/** One-click linking works: the client secret is set and the owner added the redirect URL. */
export function oauthReady() {
  const c = getDiscordConfig();
  return !!c.clientId && !!c.clientSecret && !!app?.redirectUris.includes(redirectUri());
}

// ---------- the callback ----------

/**
 * The callback's work once the state checked out: code → tokens → Discord user → link (the
 * rules of /link) → keep the tokens → push. A new link is confirmed with a DM, like /link.
 */
export async function completeOAuth(code: string, userId: string): Promise<"ok" | "taken" | "error"> {
  const tok = await tokenRequest({ grant_type: "authorization_code", code });
  if (!tok.ok) {
    recordError("oauth callback", new Error(`code exchange failed (${[tok.status || "unreachable", tok.error].filter(Boolean).join(" ")})`));
    return "error";
  }
  const me = await fetchMe(tok.tokens.access_token);
  if (!me) {
    recordError("oauth callback", new Error("reading the Discord user failed"));
    return "error";
  }
  const link = linkDiscordAccount(userId, { id: me.id, username: me.username, globalName: me.global_name, avatar: me.avatar, locale: me.locale });
  // Not revoked: that would end the grant of the account's real owner too.
  if (link.status === "taken") return "taken";
  try {
    await connectRoles(me.id, userId, tok.tokens);
  } catch (err) {
    // Linked and stored: the push is tried again in a minute.
    recordError("roles push", err);
    pushLater(me.id);
  }
  if (link.status !== "same") {
    logEvent("link", { userId: me.id, detail: { via: "oauth" } });
    const who = identify({ id: me.id, username: me.username, globalName: me.global_name });
    void announceLinked(null, me.id, who.name, who.locale ?? locOf(me.locale)).catch((err) => recordError("link announce", err));
  }
  return "ok";
}

// ---------- timers ----------

let lastDaily: string | null = null;

/**
 * Every minute: once a day from 00:05 (Amsterdam), push everyone whose roles changed, e.g. a
 * streak that ended at midnight. The first tick after a restart catches up a missed round.
 */
export async function dailyRolesTick(now = new Date()) {
  const day = dayKey(now);
  if (day === lastDaily || now.getTime() < startOfDay(now).getTime() + 5 * 60_000) return;
  lastDaily = day;
  await pushAll();
}

let started = false;

/** Once per process (bootBot): a push a minute after XP changes, and the daily round. */
export function startRoles() {
  if (started) return;
  started = true;
  onXpChanged(pushSoon);
  const tick = () => void dailyRolesTick().catch((err) => recordError("roles daily", err));
  setInterval(tick, 60_000).unref?.();
}
