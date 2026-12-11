// The Activity (game window inside a Discord call): OAuth code exchange, short-lived signed
// tokens (the site's cookies don't exist inside Discord's iframe) and the websocket that
// speaks the normal battle protocol, with one room per Activity instance. When a Discord
// battle runs in the same voice channel, the Activity joins that battle instead.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { WSContext } from "hono/ws";
import { env } from "../env";
import { participantConnection, roomForInstance, type Participant } from "../live/battle";
import { getDiscordConfig } from "./config";
import { identify, type DiscordUserLike } from "./identity";
import { lessonsInScope } from "./guilds";
import { battleForChannel } from "./handlers/battle";
import { logEvent } from "./events";

const TOKEN_TTL_MS = 3600_000;
const key = () => createHmac("sha256", `activity:${env.secret}`).update("k").digest();

export interface ActivityClaims {
  /** Discord user id. */
  d: string;
  name: string;
  /** Expiry, ms. */
  exp: number;
}

export function signActivityToken(c: Omit<ActivityClaims, "exp">, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ ...c, exp: now + TOKEN_TTL_MS })).toString("base64url");
  const sig = createHmac("sha256", key()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyActivityToken(token: string, now = Date.now()): ActivityClaims | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", key()).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ActivityClaims;
    if (typeof c.d !== "string" || typeof c.exp !== "number" || c.exp < now) return null;
    return c;
  } catch {
    return null;
  }
}

/** The participant for a token, looked up again (a link made or removed since counts). */
export function participantFor(c: ActivityClaims): Participant {
  return identify({ id: c.d, username: c.name, globalName: c.name }).participant;
}

export type ExchangeResult = { ok: true; accessToken: string; token: string; user: DiscordUserLike } | { ok: false; status: 400 | 502 | 503; error: string };

/** Exchange the Activity's authorize code for an access token and the Discord user. */
export async function exchangeCode(code: string, fetcher: typeof fetch = fetch): Promise<ExchangeResult> {
  const cfg = getDiscordConfig();
  if (!cfg.clientId || !cfg.clientSecret) return { ok: false, status: 503, error: "NOT_CONFIGURED" };
  const res = await fetcher("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "authorization_code", code }),
  }).catch(() => null);
  if (!res) return { ok: false, status: 502, error: "DISCORD_UNREACHABLE" };
  if (!res.ok) return { ok: false, status: 400, error: "BAD_CODE" };
  const tok = (await res.json()) as { access_token?: string };
  if (!tok.access_token) return { ok: false, status: 400, error: "BAD_CODE" };
  const me = await fetcher("https://discord.com/api/v10/users/@me", { headers: { authorization: `Bearer ${tok.access_token}` } }).catch(() => null);
  if (!me?.ok) return { ok: false, status: 502, error: "DISCORD_UNREACHABLE" };
  const u = (await me.json()) as { id: string; username: string; global_name?: string | null };
  const user = { id: u.id, username: u.username, globalName: u.global_name ?? null };
  const name = (user.globalName || user.username).slice(0, 40);
  return { ok: true, accessToken: tok.access_token, token: signActivityToken({ d: user.id, name }), user };
}

/** Lessons an Activity in this server may battle on (as in Discord: the server's readers). */
export function activityLessons(guildId: string | null) {
  const lessons = lessonsInScope(guildId);
  const readers = new Map<string, { id: string; title: string; lessons: { id: string; code: string; title: string; week: number }[] }>();
  for (const l of lessons) {
    const r = readers.get(l.readerId) ?? { id: l.readerId, title: l.readerTitle, lessons: [] };
    r.lessons.push({ id: l.id, code: l.code, title: l.title, week: l.week });
    readers.set(l.readerId, r);
  }
  return [...readers.values()];
}

const auth = (raw: string) => {
  try {
    const m = JSON.parse(raw) as { t?: string; token?: string; instanceId?: string; channelId?: string; guildId?: string };
    if (m.t !== "auth" || typeof m.token !== "string" || typeof m.instanceId !== "string") return null;
    const claims = verifyActivityToken(m.token);
    if (!claims) return null;
    const str = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);
    const instanceId = str(m.instanceId, 120);
    if (!instanceId) return null;
    return { claims, instanceId, channelId: str(m.channelId, 30), guildId: str(m.guildId, 30) };
  } catch {
    return null;
  }
};

type Socket = WSContext;

/** One per Activity websocket: the first message authenticates, then it's the battle protocol. */
export function activityConnection() {
  let conn: ReturnType<typeof participantConnection> | null = null;
  let authed = false;
  return {
    async onMessage(raw: string, ws: Socket) {
      if (conn) return conn.onMessage(raw, ws);
      if (authed || raw.length > 2000) return;
      const a = auth(raw);
      if (!a) {
        ws.send(JSON.stringify({ t: "error", error: "UNAUTHORIZED" }));
        ws.close(4401, "unauthorized");
        return;
      }
      authed = true;
      const me = participantFor(a.claims);
      const allowed = new Set(lessonsInScope(a.guildId).map((l) => l.id));
      conn = participantConnection(me, { instanceId: a.instanceId, allowedLessonIds: async (ids) => ids.filter((id) => allowed.has(id)) });
      ws.send(JSON.stringify({ t: "hello", me: { id: me.id, name: me.name, guest: me.guest } }));
      logEvent("activity_open", { guildId: a.guildId, userId: a.claims.d, detail: { from: "activity" } });
      // A Discord battle in this channel, else this instance's own room, else the setup screen.
      const code = (a.channelId && battleForChannel(a.channelId)) || roomForInstance(a.instanceId)?.code;
      if (code) return conn.onMessage(JSON.stringify({ t: "join", code }), ws);
      ws.send(JSON.stringify({ t: "setup" }));
    },
    onClose(ws: Socket) {
      conn?.onClose(ws);
    },
  };
}
