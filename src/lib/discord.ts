// Client types and helpers for the Discord bot: the admin control panel (/api/admin/discord),
// account linking (/api/discord/link, one click via /api/discord/oauth), Linked Roles and the
// profile card (/api/me/discord). Shapes mirror server/discord/routes.ts.
import { api } from "./api";

export type BotState = "off" | "starting" | "online" | "reconnecting" | "error";
/** Codes `status.error` can carry (server/discord/bot.ts). */
export const BOT_ERRORS = ["NO_TOKEN", "INVALID_TOKEN", "CONNECT_FAILED", "TOO_MANY_LOGINS"] as const;

export interface DiscordGuildSettings {
  /** Readers this server practises; empty = every published reader. */
  readerIds: string[];
  dailyChannelId: string | null;
  /** 0–23, Europe/Amsterdam. */
  dailyHour: number;
  locale: "nl" | "en";
  checkpoints: boolean;
  voice: boolean;
  speak: boolean;
}

export interface AdminDiscordGuild {
  guildId: string;
  name: string;
  icon: string | null;
  active: boolean;
  joinedAt: number;
  settings: DiscordGuildSettings;
  /** null while the bot is offline. */
  members: number | null;
}

export type BattleRoomState = "lobby" | "countdown" | "question" | "reveal" | "ended";

export interface LiveBattle {
  code: string;
  guildId: string;
  channelId: string;
  voiceChannelId: string | null;
  title: string;
  state: BattleRoomState;
  players: number;
  hostName: string;
}

export interface LiveListen {
  guildId: string;
  voiceChannelId: string;
  title: string;
  chapter: number;
  chapters: number;
  paused: boolean;
}

export interface DiscordEvent {
  id: number;
  guildId: string | null;
  discordUserId: string | null;
  kind: string;
  detail: Record<string, unknown> | null;
  createdAt: number;
}

/** Linked Roles at Discord (server/discord/roles/index.ts). */
export interface RolesStatus {
  /** The five metadata records are registered (the bot does this when it starts). */
  metadata: boolean;
  verificationUrl: string | null;
  expectedVerificationUrl: string;
  /** To add once in the Developer Portal → OAuth2 → Redirects. */
  redirectUri: string;
  redirectRegistered: boolean;
  /** Students with roles on. */
  connected: number;
}

export interface AdminDiscordView {
  config: { enabled: boolean; clientId: string; hasToken: boolean; hasClientSecret: boolean; tokenFromEnv: boolean };
  status: {
    state: BotState;
    error: string | null;
    since: number;
    readyAt: number | null;
    user: { id: string; tag: string; avatar: string | null } | null;
    nextRetryAt: number | null;
    ping: number | null;
    guilds: number;
  };
  invite: string | null;
  activity: { ready: boolean; urlMappings: { prefix: string; target: string }[] };
  tts: boolean;
  linked: number;
  guilds: AdminDiscordGuild[];
  readers: { id: string; title: string }[];
  live: { battles: LiveBattle[]; listens: LiveListen[]; voices: { guildId: string; channelId: string; owner: "battle" | "listen" }[] };
  stats: { perGuild: { guildId: string | null; kind: string; n: number }[]; perDay: { day: string; n: number }[] };
  events: DiscordEvent[];
  errors: { at: number; where: string; message: string }[];
  roles: RolesStatus;
  oauthReady: boolean;
}

export interface GuildChannels {
  text: { id: string; name: string }[];
  voice: { id: string; name: string; members: number }[];
}

export interface ListenSourceOption {
  name: string;
  value: string;
}

export interface MeDiscord {
  linked: { discordName: string; linkedAt: number } | null;
  botOnline: boolean;
  invite: string | null;
  /** Linked Roles on for the linked account. */
  roles: boolean;
  /** One-click linking (OAuth) is set up. */
  oauthReady: boolean;
}

export const discordKeys = {
  admin: ["admin", "discord"] as const,
  channels: (guildId: string) => ["admin", "discord", "channels", guildId] as const,
  sources: (guildId: string) => ["admin", "discord", "sources", guildId] as const,
  me: ["me", "discord"] as const,
  link: (code: string) => ["discord", "link", code] as const,
};

/**
 * The profile card and the Linked Roles page. Always served (also before the bot is set up: then
 * nothing is linked, the bot is offline and there is no invite).
 */
export const meDiscordQuery = {
  queryKey: discordKeys.me,
  queryFn: () => api.get<MeDiscord>("/me/discord"),
  retry: false,
  staleTime: 60_000,
};

/**
 * A page load, not a fetch: the server sends the browser on to Discord's consent screen.
 * `from: "discord"` marks a flow Discord started (its Linked Roles page): the result page then
 * says to go back to Discord.
 */
export const oauthStartUrl = (intent: "roles" | "link", from?: "discord") => `/api/discord/oauth/start?intent=${intent}${from ? `&from=${from}` : ""}`;

/**
 * Where the OAuth callback (or /start, when one-click linking isn't set up) lands:
 * /discord/connected?status=…&intent=…&name=…. Any other status reads as an error.
 */
export type ConnectStatus = "ok" | "taken" | "cancelled" | "expired" | "error" | "unavailable";
const CONNECT_STATUSES: readonly string[] = ["ok", "taken", "cancelled", "expired", "error", "unavailable"];
export const connectStatus = (s: string | null): ConnectStatus => (s && CONNECT_STATUSES.includes(s) ? (s as ConnectStatus) : "error");
/** The linked Discord account's name from the URL: plain text, at most 40 characters. */
export const connectedName = (s: string | null) => (s ? Array.from(s).slice(0, 40).join("").trim() : "");

/** Link codes: 8 characters, shown as ABCD-EFGH. Accepts lowercase, dashes and spaces. */
export const normalizeLinkCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const formatLinkCode = (code: string) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);
export const isLinkCode = (code: string) => /^[A-Z0-9]{8}$/.test(code);

/** A Discord id (snowflake), as the server validates it. */
export const isSnowflake = (s: string) => /^\d{15,22}$/.test(s);

/** Fill the gaps in a per-day series so the chart shows every one of the last `days` days. */
export function fillDays(perDay: { day: string; n: number }[], days = 14, now = Date.now()) {
  const counts = new Map(perDay.map((d) => [d.day, d.n]));
  const out: { day: string; n: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    // The server groups by UTC day (strftime on unixepoch), so do the same here.
    const day = new Date(now - i * 24 * 3600_000).toISOString().slice(0, 10);
    out.push({ day, n: counts.get(day) ?? 0 });
  }
  return out;
}

/** "3 d 4 u", "2 u 5 min", "12 min": how long since `from`. Units come from the caller (localized). */
export function durationParts(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return { d: Math.floor(m / 1440), h: Math.floor((m % 1440) / 60), m: m % 60 };
}
