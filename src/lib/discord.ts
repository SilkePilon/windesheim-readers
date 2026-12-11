// Client types and helpers for the Discord bot: the admin control panel (/api/admin/discord),
// account linking (/api/discord/link) and the profile card (/api/me/discord).
// Shapes mirror server/discord/routes.ts.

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
}

export const discordKeys = {
  admin: ["admin", "discord"] as const,
  channels: (guildId: string) => ["admin", "discord", "channels", guildId] as const,
  sources: (guildId: string) => ["admin", "discord", "sources", guildId] as const,
  me: ["me", "discord"] as const,
  link: (code: string) => ["discord", "link", code] as const,
};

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
