// Usage log (DB, for stats) and recent errors (memory, for the admin page).
import { and, count, desc, gte, lt, sql } from "drizzle-orm";
import { db, schema } from "../db";

export type DiscordEventKind =
  | "guild_join"
  | "guild_leave"
  | "command"
  | "link"
  | "unlink"
  | "quiz"
  | "flashcards"
  | "battle_start"
  | "battle_end"
  | "listen_start"
  | "listen_end"
  | "daily_post"
  | "daily_answer"
  | "activity_open";

export function logEvent(kind: DiscordEventKind, o: { guildId?: string | null; userId?: string | null; detail?: Record<string, unknown> } = {}) {
  try {
    db.insert(schema.discordEvent)
      .values({ kind, guildId: o.guildId ?? null, discordUserId: o.userId ?? null, detail: o.detail ?? null })
      .run();
  } catch (err) {
    console.error("[discord] event log failed", err);
  }
}

export interface DiscordErrorEntry {
  at: number;
  where: string;
  message: string;
}
const errors: DiscordErrorEntry[] = [];
const MAX_ERRORS = 100;

/** Remember an error for the admin log. Messages are trimmed; no stack traces or tokens. */
export function recordError(where: string, err: unknown) {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  // A token never belongs in a log line.
  const message = raw.replace(/[\w-]{24,}\.[\w-]{6}\.[\w-]{27,}/g, "[token]").slice(0, 300);
  errors.unshift({ at: Date.now(), where, message });
  errors.length = Math.min(errors.length, MAX_ERRORS);
  console.error(`[discord] ${where}: ${message}`);
}
export const recentErrors = () => [...errors];

const DAY = 24 * 3600 * 1000;

/** Delete events older than 90 days. */
export function pruneEvents(now = Date.now()) {
  db.delete(schema.discordEvent).where(lt(schema.discordEvent.createdAt, new Date(now - 90 * DAY))).run();
}

export function recentEvents(limit = 50) {
  return db.select().from(schema.discordEvent).orderBy(desc(schema.discordEvent.createdAt), desc(schema.discordEvent.id)).limit(limit).all();
}

/** Counts per kind per guild over the last `days` days, and per day for a chart. */
export function eventStats(days = 14, now = Date.now()) {
  const since = new Date(now - days * DAY);
  const perGuild = db
    .select({ guildId: schema.discordEvent.guildId, kind: schema.discordEvent.kind, n: count() })
    .from(schema.discordEvent)
    .where(gte(schema.discordEvent.createdAt, since))
    .groupBy(schema.discordEvent.guildId, schema.discordEvent.kind)
    .all();
  const perDay = db
    .select({
      day: sql<string>`strftime('%Y-%m-%d', ${schema.discordEvent.createdAt} / 1000, 'unixepoch')`.as("d"),
      n: count(),
    })
    .from(schema.discordEvent)
    .where(and(gte(schema.discordEvent.createdAt, since), sql`${schema.discordEvent.kind} != 'command'`))
    .groupBy(sql`d`)
    .orderBy(sql`d`)
    .all();
  return { perGuild, perDay };
}
