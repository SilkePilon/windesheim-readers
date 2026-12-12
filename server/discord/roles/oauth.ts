// Discord OAuth2 for Linked Roles and one-click linking: the signed state cookie, the authorize
// URL and Discord's token endpoints. No database here (tokens are kept by push.ts). Tokens never
// appear in a log line or an error message.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { RouteBases, Routes, type APIUser, type RESTPostOAuth2AccessTokenResult } from "discord.js";
import { env } from "../../env";
import { getDiscordConfig } from "../config";

export const SCOPES = "identify role_connections.write";
/** Signed state (state, site user, intent, from Discord), only sent to the OAuth routes. */
export const STATE_COOKIE = "wr_doauth";
export const STATE_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;

export type OAuthIntent = "roles" | "link";
export interface OAuthState {
  /** Random, also sent to Discord as `state` and compared on the way back. */
  state: string;
  userId: string;
  intent: OAuthIntent;
  /** Expiry, ms. */
  exp: number;
  /** Started from Discord (its Linked Roles page), not the profile: the result page says to go back there. */
  fromDiscord?: true;
}

const site = () => env.appUrl.replace(/\/+$/, "");
/** Where Discord sends the browser back to. The owner adds it once in the Developer Portal. */
export const redirectUri = () => `${site()}/api/discord/oauth/callback`;
/** The page Discord opens for "Linked Roles" in a server; the bot sets it itself. */
export const verificationUrl = () => `${site()}/discord/roles`;

const mac = (body: string) => {
  const key = createHmac("sha256", `discord-oauth:${env.secret}`).update("state").digest();
  return createHmac("sha256", key).update(body).digest();
};

/** The cookie value: base64url(JSON) "." base64url(HMAC-SHA256). */
export function signState(p: OAuthState): string {
  const body = Buffer.from(JSON.stringify({ state: p.state, userId: p.userId, intent: p.intent, exp: p.exp, ...(p.fromDiscord === true && { fromDiscord: true }) })).toString("base64url");
  return `${body}.${mac(body).toString("base64url")}`;
}

/** The state when it's ours, untouched and not expired; else null. */
export function verifyState(raw: string, now = Date.now()): OAuthState | null {
  const parts = raw.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, sig] = parts as [string, string];
  const want = mac(body);
  const got = Buffer.from(sig, "base64url");
  // Constant time: a forged signature learns nothing from how long the compare took.
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let p: Partial<OAuthState> | null;
  try {
    p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<OAuthState> | null;
  } catch {
    return null;
  }
  if (!p || typeof p.state !== "string" || typeof p.userId !== "string" || typeof p.exp !== "number") return null;
  if ((p.intent !== "roles" && p.intent !== "link") || p.exp < now) return null;
  return { state: p.state, userId: p.userId, intent: p.intent, exp: p.exp, ...(p.fromDiscord === true && { fromDiscord: true as const }) };
}

/** The `state` Discord sends back against the cookie's, in constant time. */
export function sameState(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** States used once, until they expire: a replayed callback (cookie and code) is refused. */
const usedStates = new Map<string, number>();

/** True the first time a (verified) state is used; false for a replay. */
export function claimState(p: OAuthState, now = Date.now()): boolean {
  for (const [state, exp] of usedStates) if (exp < now) usedStates.delete(state);
  if (usedStates.has(p.state)) return false;
  usedStates.set(p.state, p.exp);
  return true;
}

export const newState = () => randomBytes(24).toString("base64url");

/** Discord's consent screen. No `prompt=none`: a first-time student must see what they share. */
export function authorizeUrl(clientId: string, state: string) {
  const q = { client_id: clientId, response_type: "code", scope: SCOPES, redirect_uri: redirectUri(), state };
  return `https://discord.com${Routes.oauth2Authorization()}?${Object.entries(q)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&")}`;
}

/** Discord's REST API (v10) with a timeout. null: Discord couldn't be reached. */
export function discordApi(path: string, o: { method?: string; auth?: string; json?: unknown; form?: Record<string, string>; timeoutMs?: number } = {}) {
  const headers: Record<string, string> = {};
  if (o.auth) headers.authorization = o.auth;
  if (o.json !== undefined) headers["content-type"] = "application/json";
  const body = o.json !== undefined ? JSON.stringify(o.json) : o.form ? new URLSearchParams(o.form) : undefined;
  return fetch(`${RouteBases.api}${path}`, { method: o.method ?? "GET", headers, body, signal: AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS) }).catch(() => null);
}

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** Seconds. */
  expires_in: number;
  scope: string;
}
/**
 * `status` 0: Discord couldn't be reached; 503: the client id or secret isn't set. `error`: the
 * OAuth error code Discord sent (`invalid_grant`: the grant is gone; `invalid_client`: our secret).
 */
export type TokenResult = { ok: true; tokens: TokenSet } | { ok: false; status: number; error?: string };

/** POST /oauth2/token: an authorize code (with the same redirect_uri) or a refresh token. */
export async function tokenRequest(
  grant: { grant_type: "authorization_code"; code: string } | { grant_type: "refresh_token"; refresh_token: string },
): Promise<TokenResult> {
  const cfg = getDiscordConfig();
  if (!cfg.clientId || !cfg.clientSecret) return { ok: false, status: 503 };
  const form: Record<string, string> = { client_id: cfg.clientId, client_secret: cfg.clientSecret, ...grant };
  if (grant.grant_type === "authorization_code") form.redirect_uri = redirectUri();
  const res = await discordApi(Routes.oauth2TokenExchange(), { method: "POST", form });
  if (!res) return { ok: false, status: 0 };
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return { ok: false, status: res.status, ...(typeof body?.error === "string" ? { error: body.error.slice(0, 40) } : {}) };
  }
  const t = (await res.json().catch(() => null)) as Partial<RESTPostOAuth2AccessTokenResult> | null;
  if (!t?.access_token || !t.refresh_token || typeof t.expires_in !== "number") return { ok: false, status: 502 };
  return { ok: true, tokens: { access_token: t.access_token, refresh_token: t.refresh_token, expires_in: t.expires_in, scope: t.scope ?? "" } };
}

/** POST /oauth2/token/revoke. Discord ends the whole grant, whichever of its tokens is sent. */
export async function revokeToken(token: string, hint: "access_token" | "refresh_token") {
  const cfg = getDiscordConfig();
  if (!cfg.clientId || !cfg.clientSecret) return false;
  const res = await discordApi(Routes.oauth2TokenRevocation(), {
    method: "POST",
    form: { token, token_type_hint: hint, client_id: cfg.clientId, client_secret: cfg.clientSecret },
  });
  return !!res?.ok;
}

/** GET /users/@me with the student's token. */
export async function fetchMe(accessToken: string): Promise<APIUser | null> {
  const res = await discordApi(Routes.user(), { auth: `Bearer ${accessToken}` });
  if (!res?.ok) return null;
  const u = (await res.json().catch(() => null)) as APIUser | null;
  return u && typeof u.id === "string" && typeof u.username === "string" ? u : null;
}
