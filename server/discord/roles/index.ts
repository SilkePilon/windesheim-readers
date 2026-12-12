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
export { authorizeUrl, newState, sameState, signState, verifyState, STATE_COOKIE, STATE_TTL_MS, type OAuthIntent } from "./oauth";
export { dropRoles, pushRoles, pushSoon, rolesOn } from "./push";

// ---------- the application at Discord ----------

/** What Discord has for this application; null until read (bot start, admin page). */
let app: { verificationUrl: string | null; redirectUris: string[] } | null = null;
const remember = (a: Partial<APIApplication> | null) => {
  if (a) app = { verificationUrl: a.role_connections_verification_url ?? null, redirectUris: a.redirect_uris ?? [] };
};

/** GET /applications/@me (bot token): the verification URL and the redirects the owner added. */
export async function refreshAppInfo(timeoutMs?: number) {
  const token = getDiscordConfig().token;
  if (!token) {
    app = null;
    return;
  }
  const res = await discordApi(Routes.currentApplication(), { auth: `Bot ${token}`, timeoutMs });
  if (res?.ok) remember((await res.json().catch(() => null)) as APIApplication | null);
}

/**
 * At bot start: register the metadata (only when it changed) and point the verification URL at
 * the site (only when it differs). A refusal is logged and tried again at the next start.
 */
export async function syncRoles(application: string) {
  const token = getDiscordConfig().token;
  if (!token) return;
  const auth = `Bot ${token}`;
  await refreshAppInfo();
  const hash = metadataHash(application);
  if (getSync<string>("roles-meta") !== hash) {
    const res = await discordApi(Routes.applicationRoleConnectionMetadata(application), { method: "PUT", auth, json: ROLE_METADATA });
    if (res?.ok) {
      setSync("roles-meta", hash);
      console.log("[discord] registered the Linked Roles metadata");
    } else recordError("linked roles", new Error(`metadata registration failed (${res?.status ?? "unreachable"})`));
  }
  const want = verificationUrl();
  if (app && app.verificationUrl !== want) {
    const res = await discordApi(Routes.currentApplication(), { method: "PATCH", auth, json: { role_connections_verification_url: want } });
    if (res?.ok) remember((await res.json().catch(() => null)) as APIApplication | null);
    else recordError("linked roles", new Error(`verification URL update failed (${res?.status ?? "unreachable"})`));
  }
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
    recordError("oauth callback", new Error(`code exchange failed (${tok.status || "unreachable"})`));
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
