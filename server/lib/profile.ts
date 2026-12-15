// GET /api/me/profile: this week's XP per Amsterdam day and the profile's extra counts.
import { and, eq, gte } from "drizzle-orm";
import { db, schema } from "../db";
import { profileCounts } from "./badges";
import { dayKey, startOfWeek, weekKey } from "./time";

export interface ProfileOverview {
  today: string;
  week: { day: string; xp: number }[];
  stats: { cards: number; quizzes: number; masteredLessons: number };
}

/** The 7 day keys, Monday to Sunday, of the week that contains day key `today`. */
export function weekDays(today: string): string[] {
  const monday = new Date(`${weekKey(today)}T12:00:00Z`);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

/** XP summed per Amsterdam day over the week of `today`; events outside that week are ignored. */
export function bucketWeek(events: { createdAt: Date; amount: number }[], today: string) {
  const week = weekDays(today).map((day) => ({ day, xp: 0 }));
  const byDay = new Map(week.map((d) => [d.day, d]));
  for (const e of events) {
    const d = byDay.get(dayKey(e.createdAt));
    if (d) d.xp += e.amount;
  }
  return week;
}

export async function profileOverview(userId: string, now = new Date()): Promise<ProfileOverview> {
  // One clock for the whole request, so `today` and the query bound agree across midnight.
  const today = dayKey(now);
  // startOfWeek uses today's UTC offset, which is an hour off for Monday in a DST week.
  // Reading from a day earlier is safe: bucketWeek drops anything outside the week.
  const since = new Date(startOfWeek(now).getTime() - 864e5);
  const [events, stats] = await Promise.all([
    db
      .select({ createdAt: schema.xpEvent.createdAt, amount: schema.xpEvent.amount })
      .from(schema.xpEvent)
      .where(and(eq(schema.xpEvent.userId, userId), gte(schema.xpEvent.createdAt, since))),
    profileCounts(userId),
  ]);
  return { today, week: bucketWeek(events, today), stats };
}
