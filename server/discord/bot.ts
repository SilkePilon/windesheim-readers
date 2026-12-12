// Bot lifecycle inside the website process: start/stop/restart from the admin page, status
// for it, and safety rails. A bad token stops (no retry); network failures retry with
// backoff, and at most 12 logins an hour (Discord resets the token after 1000 a day).
import { createHash } from "node:crypto";
import {
  ActivityType,
  ApplicationCommandType,
  Client,
  Events,
  GatewayIntentBits,
  OAuth2Scopes,
  PermissionFlagsBits,
  Routes,
  type RESTGetAPIApplicationCommandsResult,
} from "discord.js";
import { clientIdFromToken, getCommandsHash, getDiscordConfig, getSync, setCommandsHash, setSync } from "./config";
import { bannerScene } from "./scenes";
import { setClient } from "./client";
import { commandDefinitions } from "./commands";
import { handleInteraction } from "./interactions";
import { listGuilds, markGuildInactive, upsertGuild } from "./guilds";
import { syncEmojis } from "./emoji/sync";
import { logEvent, pruneEvents, recordError } from "./events";
import { setCommandIds } from "./ui";
import { startDailyScheduler, stopDailyScheduler } from "./handlers/daily";
import { stopAllBattles } from "./handlers/battle";
import { stopAllListens } from "./handlers/listen";
import { destroyAllVoices } from "./voice/guild-voice";
import { sweepSpeechCache } from "./voice/tts";
import { startRoles, syncRoles } from "./roles";

export type BotState = "off" | "starting" | "online" | "reconnecting" | "error";

interface Status {
  state: BotState;
  error: string | null;
  since: number;
  readyAt: number | null;
  user: { id: string; tag: string; avatar: string | null } | null;
  nextRetryAt: number | null;
}

let client: Client | null = null;
let status: Status = { state: "off", error: null, since: Date.now(), readyAt: null, user: null, nextRetryAt: null };
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
const logins: number[] = [];
const MAX_LOGINS_PER_HOUR = 12;
let housekeeping: ReturnType<typeof setInterval> | null = null;

const set = (patch: Partial<Status>) => {
  status = { ...status, ...patch, since: patch.state && patch.state !== status.state ? Date.now() : status.since };
};

/** Permissions the bot asks for in its invite link. */
export const BOT_PERMISSIONS =
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.SendMessagesInThreads |
  PermissionFlagsBits.EmbedLinks |
  PermissionFlagsBits.AttachFiles |
  PermissionFlagsBits.ReadMessageHistory |
  PermissionFlagsBits.UseExternalEmojis |
  PermissionFlagsBits.Connect |
  PermissionFlagsBits.Speak |
  PermissionFlagsBits.UseEmbeddedActivities |
  PermissionFlagsBits.SetVoiceChannelStatus;

export function inviteUrl(clientId: string) {
  const u = new URL("https://discord.com/oauth2/authorize");
  u.searchParams.set("client_id", clientId);
  u.searchParams.set("permissions", BOT_PERMISSIONS.toString());
  u.searchParams.set("integration_type", "0");
  u.searchParams.set("scope", [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands].join(" "));
  return u.toString();
}

/** Register the slash commands when they changed (keeps an Activity entry-point command). */
async function syncCommands(c: Client) {
  const appId = c.application?.id;
  if (!appId) return;
  const defs = commandDefinitions();
  const hash = createHash("sha1").update(JSON.stringify(defs)).digest("hex");
  if (getCommandsHash() === hash) {
    // Unchanged: still learn the ids so cmd() can write clickable mentions.
    setCommandIds((await c.rest.get(Routes.applicationCommands(appId))) as RESTGetAPIApplicationCommandsResult);
    return;
  }
  const existing = (await c.rest.get(Routes.applicationCommands(appId))) as RESTGetAPIApplicationCommandsResult;
  // Discord refuses a bulk overwrite that drops the Activity's entry point ("Launch").
  const entry = existing.find((x) => x.type === ApplicationCommandType.PrimaryEntryPoint);
  const body = entry
    ? [...defs, { name: entry.name, type: entry.type, description: entry.description, handler: (entry as { handler?: number }).handler ?? 2, integration_types: entry.integration_types, contexts: entry.contexts }]
    : defs;
  const registered = (await c.rest.put(Routes.applicationCommands(appId), { body })) as RESTGetAPIApplicationCommandsResult;
  setCommandIds(registered);
  setCommandsHash(hash);
  console.log(`[discord] registered ${defs.length} commands`);
}

function syncGuilds(c: Client) {
  const live = new Set<string>();
  for (const g of c.guilds.cache.values()) {
    upsertGuild({ id: g.id, name: g.name, icon: g.icon });
    live.add(g.id);
  }
  for (const row of listGuilds()) if (row.active && !live.has(row.guildId)) markGuildInactive(row.guildId);
}

function scheduleRetry() {
  if (retryTimer) return;
  const delay = Math.min(10 * 60_000, 30_000 * 2 ** retries);
  retries++;
  set({ nextRetryAt: Date.now() + delay });
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void startBot();
  }, delay);
  retryTimer.unref?.();
}

const isFatalLoginError = (err: unknown) => {
  const e = err as { code?: string | number; message?: string };
  return e?.code === "TokenInvalid" || e?.code === 4004 || e?.code === 4014 || /invalid token|disallowed intent|Used disallowed intents/i.test(String(e?.message));
};

/**
 * The bot's profile banner (and the /help picture) from one design. Discord rate-limits banner
 * changes hard, so it is only uploaded when the rendered picture or the application changed
 * (a token moved to another Discord app sets that app's banner too); failures are recorded.
 */
export async function syncBanner(c: Client): Promise<void> {
  try {
    const scene = await bannerScene({ width: 1360, height: 480 }, "nl");
    const app = c.application?.id ?? c.user!.id;
    const hash = createHash("sha256").update(`${app}:`).update(scene.png).digest("hex");
    if (getSync<string>("banner") === hash) return;
    await c.user!.setBanner(scene.png);
    setSync("banner", hash);
  } catch (err) {
    recordError("bot banner", err);
  }
}

export async function startBot(): Promise<Status> {
  if (client) return status;
  const cfg = getDiscordConfig();
  if (!cfg.enabled || !cfg.token) {
    set({ state: "off", error: cfg.enabled ? "NO_TOKEN" : null, nextRetryAt: null });
    return status;
  }
  const now = Date.now();
  while (logins.length && now - logins[0]! > 3600_000) logins.shift();
  if (logins.length >= MAX_LOGINS_PER_HOUR) {
    set({ state: "error", error: "TOO_MANY_LOGINS" });
    scheduleRetry();
    return status;
  }
  logins.push(now);
  set({ state: "starting", error: null, nextRetryAt: null });

  const c = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    allowedMentions: { parse: [] },
  });
  client = c;

  // A restart while this client was still logging in replaced it: it must not touch the state.
  const mine = () => client === c;
  c.once(Events.ClientReady, async (ready) => {
    if (!mine()) return void c.destroy().catch(() => {});
    retries = 0;
    setClient(ready);
    set({ state: "online", readyAt: Date.now(), user: { id: ready.user.id, tag: ready.user.tag, avatar: ready.user.displayAvatarURL({ size: 64 }) } });
    ready.user.setPresence({ activities: [{ name: "/help · Windesheim Readers", type: ActivityType.Playing }] });
    try {
      syncGuilds(ready);
    } catch (err) {
      recordError("guild sync", err);
    }
    try {
      await syncCommands(ready);
    } catch (err) {
      recordError("command sync", err);
    }
    void syncEmojis(ready);
    void syncBanner(ready);
    // Linked Roles: metadata, verification URL and the redirects the owner added.
    void syncRoles(ready.application.id).catch((err) => recordError("linked roles", err));
    startDailyScheduler();
    console.log(`[discord] online as ${ready.user.tag} in ${ready.guilds.cache.size} servers`);
  });
  c.on(Events.InteractionCreate, (i) => void handleInteraction(i));
  c.on(Events.GuildCreate, (g) => {
    upsertGuild({ id: g.id, name: g.name, icon: g.icon });
    logEvent("guild_join", { guildId: g.id, detail: { name: g.name } });
  });
  c.on(Events.GuildUpdate, (_old, g) => upsertGuild({ id: g.id, name: g.name, icon: g.icon }));
  c.on(Events.GuildDelete, (g) => {
    markGuildInactive(g.id);
    logEvent("guild_leave", { guildId: g.id });
  });
  c.on(Events.ShardDisconnect, () => mine() && set({ state: "reconnecting" }));
  c.on(Events.ShardReconnecting, () => mine() && set({ state: "reconnecting" }));
  c.on(Events.ShardResume, () => mine() && set({ state: "online" }));
  c.on(Events.ShardReady, () => mine() && c.isReady() && set({ state: "online" }));
  c.on(Events.Error, (err) => recordError("client", err));
  c.on(Events.ShardError, (err) => recordError("gateway", err));

  try {
    // A token for another app than the configured id would register commands elsewhere.
    const tokenApp = clientIdFromToken(cfg.token);
    if (cfg.clientId && tokenApp && tokenApp !== cfg.clientId) throw Object.assign(new Error("Token belongs to another application"), { code: "TokenInvalid" });
    await c.login(cfg.token);
  } catch (err) {
    try {
      await c.destroy();
    } catch {
      /* not connected */
    }
    if (!mine()) return status; // stopped or replaced meanwhile
    recordError("login", err);
    client = null;
    setClient(null);
    if (isFatalLoginError(err)) set({ state: "error", error: "INVALID_TOKEN" });
    else {
      set({ state: "error", error: "CONNECT_FAILED" });
      scheduleRetry();
    }
  }
  if (!housekeeping) {
    housekeeping = setInterval(() => {
      try {
        pruneEvents();
      } catch (err) {
        recordError("prune events", err);
      }
      void sweepSpeechCache();
    }, 24 * 3600_000);
    housekeeping.unref?.();
  }
  return status;
}

export async function stopBot(): Promise<Status> {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retries = 0;
  stopDailyScheduler();
  stopAllBattles();
  stopAllListens();
  destroyAllVoices();
  const c = client;
  client = null;
  setClient(null);
  if (c) {
    try {
      await c.destroy();
    } catch (err) {
      recordError("stop", err);
    }
  }
  set({ state: "off", error: null, readyAt: null, nextRetryAt: null });
  return status;
}

export async function restartBot() {
  await stopBot();
  return startBot();
}

export function botStatus() {
  const c = client;
  return {
    ...status,
    ping: c?.isReady() ? Math.round(c.ws.ping) : null,
    guilds: c?.isReady() ? c.guilds.cache.size : 0,
  };
}

/** Called once when the website starts: brings the bot up when it is enabled. Never throws. */
export function bootBot() {
  if (process.env.NODE_ENV === "test") return;
  startRoles();
  void startBot().catch((err) => recordError("boot", err));
}

