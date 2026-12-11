// Per-server settings and the content a server practises.
import { and, asc, eq, inArray, like, or, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { DiscordGuildSettings } from "../db/schema";

export const DEFAULT_GUILD_SETTINGS: DiscordGuildSettings = {
  readerIds: [],
  dailyChannelId: null,
  dailyHour: 9,
  locale: "nl",
  checkpoints: true,
  voice: true,
  speak: true,
};

export function guildRow(guildId: string) {
  return db.select().from(schema.discordGuild).where(eq(schema.discordGuild.guildId, guildId)).get() ?? null;
}

export function guildSettings(guildId: string | null | undefined): DiscordGuildSettings {
  if (!guildId) return { ...DEFAULT_GUILD_SETTINGS };
  return { ...DEFAULT_GUILD_SETTINGS, ...(guildRow(guildId)?.settings ?? {}) };
}

/** The bot joined (or is in) a server: create or refresh its row. */
export function upsertGuild(g: { id: string; name: string; icon: string | null }) {
  db.insert(schema.discordGuild)
    .values({ guildId: g.id, name: g.name, icon: g.icon, active: true })
    .onConflictDoUpdate({ target: schema.discordGuild.guildId, set: { name: g.name, icon: g.icon, active: true, updatedAt: new Date() } })
    .run();
}

export function markGuildInactive(guildId: string) {
  db.update(schema.discordGuild).set({ active: false, updatedAt: new Date() }).where(eq(schema.discordGuild.guildId, guildId)).run();
}

export function updateGuildSettings(guildId: string, patch: Partial<DiscordGuildSettings>) {
  const row = guildRow(guildId);
  if (!row) return null;
  const settings = { ...row.settings, ...patch };
  db.update(schema.discordGuild).set({ settings, updatedAt: new Date() }).where(eq(schema.discordGuild.guildId, guildId)).run();
  return { ...DEFAULT_GUILD_SETTINGS, ...settings };
}

export function listGuilds() {
  return db.select().from(schema.discordGuild).orderBy(asc(schema.discordGuild.name)).all();
}

/** Published readers this server practises (its pick, or all published). DMs: all published. */
export function readersInScope(guildId: string | null | undefined) {
  const { readerIds } = guildSettings(guildId);
  const published = db
    .select({ id: schema.reader.id, title: schema.reader.title, course: schema.reader.course, language: schema.reader.language })
    .from(schema.reader)
    .where(and(eq(schema.reader.published, true), eq(schema.reader.status, "ready")))
    .orderBy(asc(schema.reader.title))
    .all();
  const picked = readerIds.length ? published.filter((r) => readerIds.includes(r.id)) : published;
  // A stale pick (all its readers unpublished) falls back to everything.
  return picked.length ? picked : published;
}

export type ScopedLesson = { id: string; code: string; title: string; week: number; readerId: string; readerTitle: string };

export function lessonsInScope(guildId: string | null | undefined, opts: { search?: string; readerId?: string; limit?: number } = {}): ScopedLesson[] {
  const readers = readersInScope(guildId);
  const ids = opts.readerId ? readers.filter((r) => r.id === opts.readerId).map((r) => r.id) : readers.map((r) => r.id);
  if (!ids.length) return [];
  const q = opts.search?.trim();
  return db
    .select({
      id: schema.lesson.id,
      code: schema.lesson.code,
      title: schema.lesson.title,
      week: schema.lesson.week,
      readerId: schema.lesson.readerId,
      readerTitle: schema.reader.title,
    })
    .from(schema.lesson)
    .innerJoin(schema.reader, eq(schema.reader.id, schema.lesson.readerId))
    .where(
      and(
        inArray(schema.lesson.readerId, ids),
        eq(schema.lesson.status, "ready"),
        q ? or(like(schema.lesson.code, `%${q}%`), like(schema.lesson.title, `%${q}%`)) : undefined,
      ),
    )
    .orderBy(asc(schema.reader.title), asc(schema.lesson.week), asc(schema.lesson.position))
    .limit(opts.limit ?? 500)
    .all();
}

/** A lesson by id, only when it is in this server's scope. */
export function scopedLesson(guildId: string | null | undefined, lessonId: string) {
  return lessonsInScope(guildId).find((l) => l.id === lessonId) ?? null;
}

/** Number of auto-gradable questions per lesson (mc/tf, and fill for solo quizzes). */
export function questionCounts(lessonIds: string[], types: ("mc" | "tf" | "fill")[] = ["mc", "tf"]) {
  if (!lessonIds.length) return new Map<string, number>();
  const rows = db
    .select({ lessonId: schema.question.lessonId, n: sql<number>`count(*)` })
    .from(schema.question)
    .where(and(inArray(schema.question.lessonId, lessonIds), inArray(schema.question.type, types)))
    .groupBy(schema.question.lessonId)
    .all();
  return new Map(rows.map((r) => [r.lessonId, Number(r.n)]));
}
