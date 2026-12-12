// HTTP for the Discord bot: the admin control panel (/api/admin/discord), account linking
// for students (/api/discord/link, /api/me/discord), Linked Roles and one-click linking
// (/api/discord/oauth) and the Activity (/api/discord/activity).
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { ChannelType } from "discord.js";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { env } from "../env";
import { requireAdmin, requireUser, userFromHeaders, type AppEnv } from "../middleware";
import { RateLimiter } from "../lib/rate-limit";
import { clientIp } from "../lib/client-ip";
import { endRoom, siteParticipant, startRoom } from "../live/battle";
import { COUNT_MAX, COUNT_MIN, DISCORD_DEFAULT_SECONDS, QUESTION_SECONDS, type BattleSettings } from "../../shared/battle";
import { isReturnPath } from "../../shared/app-path";
import { discordConfigPublic, getDiscordConfig, updateDiscordConfig } from "./config";
import { botStatus, inviteUrl, restartBot, stopBot } from "./bot";
import { getClient } from "./client";
import { DEFAULT_GUILD_SETTINGS, guildRow, guildSettings, lessonsInScope, listGuilds, updateGuildSettings } from "./guilds";
import { confirmLinkCode, identify, linkForUser, peekLinkCode, unlinkUser } from "./identity";
import { eventStats, logEvent, recentErrors, recentEvents, recordError } from "./events";
import { announceLinked } from "./handlers/misc";
import { liveBattles, startBattle } from "./handlers/battle";
import { listenOptions, liveListens, startListen, stopListen } from "./handlers/listen";
import { postDaily } from "./handlers/daily";
import { activeVoices } from "./voice/guild-voice";
import { ttsAvailable } from "./voice/tts";
import { activityLessons, exchangeCode, signActivityToken, verifyActivityToken } from "./activity";
import { copy } from "./i18n";
import {
  authorizeUrl,
  claimState,
  completeOAuth,
  newState,
  oauthReady,
  refreshAppInfo,
  rolesOn,
  rolesStatus,
  sameState,
  signState,
  STATE_COOKIE,
  STATE_TTL_MS,
  verifyState,
  type OAuthIntent,
} from "./roles";

const snowflake = z.string().regex(/^\d{15,22}$/);
const limited = (limiter: RateLimiter, key: string) => {
  if (env.rateLimitDisabled) return null;
  const r = limiter.hit(key);
  return r.ok ? null : Math.ceil(r.retryAfterMs / 1000);
};
const tooMany = (c: Context, retryAfter: number) => {
  c.header("Retry-After", String(retryAfter));
  return c.json({ error: "RATE_LIMITED", retryAfter }, 429);
};

// ---------- admin ----------

const configBody = z
  .object({
    enabled: z.boolean().optional(),
    clientId: z.union([snowflake, z.literal("")]).optional(),
    token: z.string().max(200).optional(),
    clientSecret: z.string().max(200).optional(),
  })
  .strict();

const guildSettingsBody = z
  .object({
    readerIds: z.array(z.string().max(64)).max(200).optional(),
    dailyChannelId: z.union([snowflake, z.null()]).optional(),
    dailyHour: z.number().int().min(0).max(23).optional(),
    locale: z.enum(["nl", "en"]).optional(),
    checkpoints: z.boolean().optional(),
    voice: z.boolean().optional(),
    speak: z.boolean().optional(),
  })
  .strict();

const battleBody = z
  .object({
    textChannelId: snowflake,
    voiceChannelId: snowflake.nullable().optional(),
    readerId: z.string().max(64).optional(),
    lessonIds: z.array(z.string().max(64)).max(200).optional(),
    count: z.number().int().min(COUNT_MIN).max(COUNT_MAX).default(10),
    seconds: z
      .number()
      .int()
      .refine((v) => (QUESTION_SECONDS as readonly number[]).includes(v))
      .default(DISCORD_DEFAULT_SECONDS),
  })
  .strict();

const listenBody = z.object({ voiceChannelId: snowflake, textChannelId: snowflake.optional(), source: z.string().max(120) }).strict();

function publicHost() {
  return env.appUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

async function adminView() {
  const cfg = discordConfigPublic();
  const client = getClient();
  const linked = db.select({ n: count() }).from(schema.discordLink).get()?.n ?? 0;
  const host = publicHost();
  // The owner may just have added the redirect URL in the Developer Portal: ask Discord again, at
  // most once a minute and without waiting for it (the page never waits on Discord). What it
  // says shows from the next load of the page.
  void refreshAppInfo(4000, 60_000).catch((err) => recordError("linked roles", err));
  return {
    config: cfg,
    status: botStatus(),
    invite: cfg.clientId ? inviteUrl(cfg.clientId) : null,
    activity: {
      ready: !!cfg.clientId && cfg.hasClientSecret,
      // Discord tries mappings in order (not longest prefix first): "/" must come last.
      urlMappings: [
        { prefix: "/api", target: `${host}/api` },
        { prefix: "/assets", target: `${host}/assets` },
        { prefix: "/brand", target: `${host}/brand` },
        { prefix: "/", target: `${host}/activity` },
      ],
    },
    tts: await ttsAvailable(),
    linked,
    guilds: listGuilds().map((g) => ({
      guildId: g.guildId,
      name: g.name,
      icon: g.icon ? `https://cdn.discordapp.com/icons/${g.guildId}/${g.icon}.png?size=64` : null,
      active: g.active,
      joinedAt: g.joinedAt.getTime(),
      settings: { ...DEFAULT_GUILD_SETTINGS, ...g.settings },
      members: client?.guilds.cache.get(g.guildId)?.memberCount ?? null,
    })),
    readers: db
      .select({ id: schema.reader.id, title: schema.reader.title })
      .from(schema.reader)
      .where(eq(schema.reader.published, true))
      .all(),
    live: { battles: liveBattles(), listens: liveListens(), voices: activeVoices() },
    stats: eventStats(),
    events: recentEvents(40).map((e) => ({ ...e, createdAt: e.createdAt.getTime() })),
    errors: recentErrors(),
    roles: rolesStatus(),
    oauthReady: oauthReady(),
  };
}

/** The server (bot online) and, if given, channels that really belong to it. */
function liveGuild(id: string, ...channelIds: (string | null | undefined)[]) {
  const g = getClient()?.guilds.cache.get(id);
  if (!g) return { error: "BOT_OFFLINE" as const, status: 409 as const };
  if (channelIds.some((ch) => ch && !g.channels.cache.has(ch))) return { error: "BAD_CHANNEL" as const, status: 400 as const };
  return { guild: g };
}

/** Only the bot's own battles are driven from here (not someone's battle on the site). */
const isDiscordBattle = (code: string) => liveBattles().some((b) => b.code === code);

export const adminDiscord = new Hono<AppEnv>()
  .use(requireUser, requireAdmin)
  .get("/", async (c) => c.json(await adminView()))

  .put("/config", async (c) => {
    const body = configBody.parse(await c.req.json());
    updateDiscordConfig(body);
    const cfg = getDiscordConfig();
    if (cfg.enabled && cfg.token) await restartBot();
    else await stopBot();
    return c.json(await adminView());
  })

  .post("/restart", async (c) => {
    await restartBot();
    return c.json(await adminView());
  })

  .put("/guilds/:id", async (c) => {
    const id = c.req.param("id");
    if (!guildRow(id)) return c.json({ error: "NOT_FOUND" }, 404);
    const patch = guildSettingsBody.parse(await c.req.json());
    return c.json(updateGuildSettings(id, patch));
  })

  /** Channels of a server, for the pickers (needs the bot online). */
  .get("/guilds/:id/channels", (c) => {
    const g = getClient()?.guilds.cache.get(c.req.param("id"));
    if (!g) return c.json({ error: "BOT_OFFLINE" }, 409);
    const chans = [...g.channels.cache.values()];
    return c.json({
      text: chans
        .filter((ch) => ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement)
        .sort((a, b) => ("rawPosition" in a && "rawPosition" in b ? a.rawPosition - b.rawPosition : 0))
        .map((ch) => ({ id: ch.id, name: ch.name })),
      voice: chans
        .filter((ch) => ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice)
        .map((ch) => ({ id: ch.id, name: ch.name, members: "members" in ch && typeof ch.members !== "function" ? (ch.members as Map<string, unknown>).size : 0 })),
    });
  })

  .get("/guilds/:id/sources", (c) => {
    const id = c.req.param("id");
    if (!guildRow(id)) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(listenOptions(id, copy(guildSettings(id).locale), "", 200));
  })

  /** Start a battle in a server from the site; the admin hosts (doesn't play). */
  .post("/guilds/:id/battle", async (c) => {
    const id = c.req.param("id");
    const body = battleBody.parse(await c.req.json());
    const g = liveGuild(id, body.textChannelId, body.voiceChannelId);
    if ("error" in g) return c.json({ error: g.error }, g.status);
    const scope = lessonsInScope(id, { readerId: body.readerId });
    const lessonIds = body.lessonIds?.length ? body.lessonIds.filter((l) => scope.some((s) => s.id === l)) : scope.map((l) => l.id);
    if (!lessonIds.length) return c.json({ error: "NO_LESSONS" }, 400);
    const u = c.get("user");
    const res = await startBattle({
      guildId: id,
      channelId: body.textChannelId,
      host: siteParticipant(u),
      hostDiscordId: linkForUser(u.id)?.discordUserId ?? null,
      lessonIds,
      count: body.count,
      seconds: body.seconds as BattleSettings["questionSeconds"],
      voiceChannelId: body.voiceChannelId ?? null,
      hostPlays: false,
    });
    return res.ok ? c.json({ code: res.code }) : c.json({ error: "START_FAILED", message: res.error }, 400);
  })

  .post("/guilds/:id/listen", async (c) => {
    const id = c.req.param("id");
    const body = listenBody.parse(await c.req.json());
    const g = liveGuild(id, body.voiceChannelId, body.textChannelId);
    if ("error" in g) return c.json({ error: g.error }, g.status);
    const res = await startListen({
      guildId: id,
      voiceChannelId: body.voiceChannelId,
      // A voice channel has its own text chat: the panel goes there by default.
      textChannelId: body.textChannelId ?? body.voiceChannelId,
      sourceKey: body.source,
      startedBy: "Windesheim Readers",
    });
    return res.ok ? c.json({ ok: true }) : c.json({ error: "START_FAILED", message: res.error }, 400);
  })

  .post("/guilds/:id/listen/stop", (c) => c.json({ stopped: stopListen(c.req.param("id")) }))

  .post("/guilds/:id/daily", async (c) => {
    const id = c.req.param("id");
    if (!getClient()?.guilds.cache.has(id)) return c.json({ error: "BOT_OFFLINE" }, 409);
    const res = await postDaily(id);
    return res.ok ? c.json({ ok: true }) : c.json({ error: res.error }, 400);
  })

  .post("/battles/:code/start", (c) => {
    const code = c.req.param("code");
    if (!isDiscordBattle(code)) return c.json({ error: "NOT_FOUND" }, 404);
    startRoom(code);
    return c.json({ ok: true });
  })
  .post("/battles/:code/stop", (c) => {
    const code = c.req.param("code");
    if (!isDiscordBattle(code)) return c.json({ error: "NOT_FOUND" }, 404);
    endRoom(code, "host");
    return c.json({ ok: true });
  });

// ---------- students: linking ----------

const linkLimiter = new RateLimiter([{ limit: 10, windowMs: 10 * 60_000 }]);

export const discordUser = new Hono<AppEnv>()
  .use(requireUser)
  .get("/link/:code", (c) => {
    const row = peekLinkCode(c.req.param("code"));
    if (!row) return c.json({ error: "INVALID_CODE" }, 404);
    return c.json({ discordName: row.discordName, expiresAt: row.expiresAt.getTime() });
  })
  .post("/link", async (c) => {
    const u = c.get("user");
    const wait = limited(linkLimiter, u.id);
    if (wait) return tooMany(c, wait);
    const { code } = z.object({ code: z.string().min(4).max(20) }).strict().parse(await c.req.json());
    const res = confirmLinkCode(code, u.id);
    if (!res.ok) return c.json({ error: res.error }, res.error === "INVALID_CODE" ? 404 : 409);
    logEvent("link", { userId: res.discordUserId });
    // Confirm in Discord as well (the /link reply turns into "linked!", or a DM).
    const linked = identify({ id: res.discordUserId, username: res.discordName });
    void announceLinked(code, res.discordUserId, linked.name, linked.locale).catch((err) => recordError("link announce", err));
    return c.json({ discordName: res.discordName });
  });

export const meDiscord = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", (c) => {
    const userId = c.get("user").id;
    const link = linkForUser(userId);
    const cfg = getDiscordConfig();
    return c.json({
      linked: link ? { discordName: link.discordName, linkedAt: link.linkedAt.getTime() } : null,
      botOnline: botStatus().state === "online",
      invite: cfg.enabled && cfg.clientId ? inviteUrl(cfg.clientId) : null,
      /** Linked Roles on for the linked account. */
      roles: !!link && rolesOn(link.discordUserId, userId),
      /** One-click linking (OAuth) is set up. */
      oauthReady: oauthReady(),
    });
  })
  .delete("/", (c) => {
    const removed = unlinkUser(c.get("user").id);
    if (removed) logEvent("unlink", { userId: removed.discordUserId });
    return c.json({ ok: true });
  });

// ---------- Linked Roles and one-click linking (OAuth) ----------

type ConnectedStatus = "ok" | "taken" | "error" | "cancelled" | "expired" | "unavailable";
/** Characters of the Discord account's name that travel in the URL (Discord allows 32). */
const NAME_MAX = 40;
const urlName = (s: string) => Array.from(s).slice(0, NAME_MAX).join("");

/**
 * The result page. `intent` once the state checked out, `from=discord` when the flow started on
 * Discord's Linked Roles page, `name` (URL-encoded) of the linked account.
 */
function connectedPage(status: ConnectedStatus, o: { intent?: OAuthIntent; fromDiscord?: boolean; name?: string } = {}) {
  const q = new URLSearchParams({ status });
  if (o.intent) q.set("intent", o.intent);
  if (o.fromDiscord) q.set("from", "discord");
  const name = o.name && urlName(o.name);
  if (name) q.set("name", name);
  return `/discord/connected?${q}`;
}
const stateCookie = { path: "/api/discord/oauth", httpOnly: true, sameSite: "Lax", secure: env.isProd } as const;

/** The site page that sent the browser to /start (to return to after logging in), else the flow's own page. */
function startedFrom(referer: string | undefined, intent: OAuthIntent) {
  try {
    const u = new URL(referer ?? "");
    const path = `${u.pathname}${u.search}`;
    // Not an API URL, nor the result page (the login page checks the same): trying again from
    // there starts at the flow's own page.
    if (u.origin === new URL(env.appUrl).origin && isReturnPath(path)) return path;
  } catch {
    // No referer, or not a URL.
  }
  return intent === "link" ? "/profile" : "/discord/roles";
}

/** Where the callback sends the browser: always a page on the site. */
async function callbackTarget(c: Context, rawState: string | undefined) {
  const q = c.req.query();
  const signed = rawState ? verifyState(rawState) : null;
  // Ours, not expired and the one Discord sent back: from here on every page knows the flow.
  const state = signed && sameState(q.state ?? "", signed.state) ? signed : null;
  const page = (status: ConnectedStatus, name?: string) => connectedPage(status, { intent: state?.intent, fromDiscord: state?.fromDiscord, name });
  if (q.error) return page(q.error === "access_denied" ? "cancelled" : "error");
  // Started in another browser, more than 10 minutes ago, not by us, or used before: start again.
  if (!state || !claimState(state)) return page("expired");
  // Logged out (or in as someone else) in between.
  const user = await userFromHeaders(c.req.raw.headers);
  if (user?.id !== state.userId) return page("expired");
  if (!q.code) return page("error");
  let status: Awaited<ReturnType<typeof completeOAuth>>;
  try {
    status = await completeOAuth(q.code, user.id);
  } catch (err) {
    recordError("oauth callback", err);
    return page("error");
  }
  return status === "ok" ? page("ok", linkForUser(user.id)?.discordName) : page(status);
}

export const discordOAuth = new Hono<AppEnv>()
  /**
   * From the site (profile, /discord/roles) to Discord's consent screen. A page load, so never
   * JSON: not set up → a page that says so; logged out → login, then back to where it started.
   */
  .get("/start", async (c) => {
    const intent: OAuthIntent = c.req.query("intent") === "link" ? "link" : "roles";
    // The Linked Roles page Discord opens marks its flow (?from=discord); the profile's buttons don't.
    const fromDiscord = c.req.query("from") === "discord";
    const clientId = getDiscordConfig().clientId;
    if (!clientId || !oauthReady()) return c.redirect(connectedPage("unavailable", { intent, fromDiscord }), 302);
    const user = await userFromHeaders(c.req.raw.headers);
    if (!user) return c.redirect(`/login?${new URLSearchParams({ from: startedFrom(c.req.header("referer"), intent) })}`, 302);
    const state = newState();
    const value = signState({ state, userId: user.id, intent, exp: Date.now() + STATE_TTL_MS, ...(fromDiscord && { fromDiscord }) });
    setCookie(c, STATE_COOKIE, value, { ...stateCookie, maxAge: STATE_TTL_MS / 1000 });
    return c.redirect(authorizeUrl(clientId, state), 302);
  })
  /** Discord sends the browser back here. Never a 401 or a 500: every outcome is a page on the site. */
  .get("/callback", async (c) => {
    const raw = getCookie(c, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, stateCookie);
    let to: string = connectedPage("error");
    try {
      to = await callbackTarget(c, raw);
    } catch (err) {
      recordError("oauth callback", err);
    }
    return c.redirect(to, 302);
  });

// ---------- Activity ----------

// Per IP, but Activity requests arrive through Discord's proxy (it hides players' IPs), so a
// whole class shares a bucket: a flood backstop. Discord's single-use OAuth codes are the gate.
const tokenLimiter = new RateLimiter([{ limit: 600, windowMs: 10 * 60_000 }]);
const bearer = (c: Context) => verifyActivityToken((c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, ""));

export const activityApi = new Hono()
  /** Public: what the Activity needs before it can authorize (no secrets). */
  .get("/config", (c) => c.json({ clientId: getDiscordConfig().clientId ?? null, siteUrl: env.appUrl.replace(/\/$/, ""), dev: !env.isProd }))
  .post("/token", async (c) => {
    const wait = limited(tokenLimiter, clientIp(c));
    if (wait) return tooMany(c, wait);
    const { code } = z.object({ code: z.string().min(1).max(200) }).strict().parse(await c.req.json());
    const res = await exchangeCode(code);
    if (!res.ok) return c.json({ error: res.error }, res.status);
    return c.json({ access_token: res.accessToken, token: res.token });
  })
  .get("/lessons", (c) => {
    if (!bearer(c)) return c.json({ error: "UNAUTHORIZED" }, 401);
    const guildId = c.req.query("guildId");
    return c.json(activityLessons(guildId && /^\d{15,22}$/.test(guildId) ? guildId : null));
  })
  /** Development only: a guest token so the Activity can be opened in a normal browser. */
  .post("/dev-token", async (c) => {
    if (env.isProd) return c.json({ error: "NOT_FOUND" }, 404);
    const { name } = z.object({ name: z.string().min(1).max(40) }).strict().parse(await c.req.json());
    const id = `9${Math.floor(Math.random() * 1e17)}`.slice(0, 18);
    return c.json({ token: signActivityToken({ d: id, name }), discordId: id });
  });

