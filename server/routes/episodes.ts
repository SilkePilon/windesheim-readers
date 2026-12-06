// Student endpoints for the weekly audio episodes: meta, ranged MP3, progress + one-time XP.
import { Hono } from "hono";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { limits } from "../limits";
import { requireUser, type AppEnv } from "../middleware";
import { visibleReader } from "../lib/visibility";
import { award, LISTENED_SHARE } from "./learn";
import { episodeChapterPath } from "../ai/episodes";
import { serveChapter } from "../lib/audio-file";
import { hashSeed } from "../../shared/rng";
import { XP } from "../../shared/game";
import * as input from "../lib/input";

const positiveInt = (v: string) => (/^\d{1,6}$/.test(v) && Number(v) >= 1 ? Number(v) : null);

/** The episode of a visible reader's week; `null` means 404 (hidden reader or no such episode). */
async function visibleEpisode(u: Parameters<typeof visibleReader>[0], readerId: string, weekParam: string) {
  const week = positiveInt(weekParam);
  if (week == null) return null;
  const reader = await visibleReader(u, readerId);
  if (!reader) return null;
  const ep = await db.query.readerEpisode.findFirst({
    where: and(eq(schema.readerEpisode.readerId, reader.id), eq(schema.readerEpisode.week, week)),
  });
  return ep ? { reader, week, ep } : null;
}
const episodeTotalMs = (chapters: { durationMs: number }[]) => chapters.reduce((a, c) => a + c.durationMs, 0);
/** Changes whenever the audio is regenerated, so the client starts a fresh player (and drops stale local positions). */
const episodeVersion = (ep: { generatedAt: Date | null; chapters: { n: number; durationMs: number; bytes: number }[] }) =>
  String(ep.generatedAt?.getTime() ?? hashSeed(ep.chapters.map((c) => `${c.n}:${c.durationMs}:${c.bytes}`).join(",")));

// requireUser per route, not `.use()`: mounted on /api, a router-wide middleware would also run
// (a second session lookup) for every /api request that falls through to `learn`.
export const episodes = new Hono<AppEnv>()

  // ----- weekly episodes (audio; students never get the script) -----
  .get("/readers/:id/episodes/:week", requireUser, async (c) => {
    const u = c.get("user");
    const found = await visibleEpisode(u, c.req.param("id"), c.req.param("week"));
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    const { reader, week, ep } = found;
    // Playable whenever a complete audio set is stored, also while it is regenerated or after a failed regeneration.
    if (!ep.chapters.length) return c.json({ error: "AUDIO_NOT_READY" }, 409);
    const p = await db.query.episodeProgress.findFirst({
      where: and(eq(schema.episodeProgress.userId, u.id), eq(schema.episodeProgress.readerId, reader.id), eq(schema.episodeProgress.week, week)),
    });
    return c.json({
      week,
      title: ep.title ?? "",
      status: ep.status,
      version: episodeVersion(ep),
      chapters: ep.chapters.map((ch) => ({ n: ch.n, title: ep.script?.chapters[ch.n - 1]?.title ?? "", durationMs: ch.durationMs })),
      totalMs: episodeTotalMs(ep.chapters),
      positionMs: p?.positionMs ?? 0,
      listenMs: p?.listenMs ?? 0,
    });
  })

  .get("/readers/:id/episodes/:week/:file{[0-9]+\\.mp3}", requireUser, async (c) => {
    const found = await visibleEpisode(c.get("user"), c.req.param("id"), c.req.param("week"));
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    const n = Number.parseInt(c.req.param("file"), 10);
    if (!found.ep.chapters.some((ch) => ch.n === n)) return c.json({ error: "NOT_FOUND" }, 404);
    return serveChapter(c, episodeChapterPath(found.reader.id, found.week, n));
  })

  /** Resume position + listen credit. Pays XP.episodeListen once per student and episode; never touches lesson progress. */
  .post("/readers/:id/episodes/:week/progress", requireUser, limits.writes, async (c) => {
    const u = c.get("user");
    const found = await visibleEpisode(u, c.req.param("id"), c.req.param("week"));
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    const { reader, week, ep } = found;
    const body = input.audioProgress.parse(await c.req.json());
    if (!ep.chapters.length) return c.json({ error: "AUDIO_NOT_READY" }, 409);
    const totalMs = episodeTotalMs(ep.chapters);
    const positionMs = Math.min(body.positionMs, totalMs);
    const heard = Math.min(body.heardMs ?? body.positionMs, totalMs);
    const [row] = await db
      .insert(schema.episodeProgress)
      .values({ userId: u.id, readerId: reader.id, week, positionMs, listenMs: heard })
      .onConflictDoUpdate({
        target: [schema.episodeProgress.userId, schema.episodeProgress.readerId, schema.episodeProgress.week],
        set: { positionMs, listenMs: sql`max(${schema.episodeProgress.listenMs}, ${heard})`, updatedAt: new Date() },
      })
      .returning({ listenMs: schema.episodeProgress.listenMs });
    const listenMs = row?.listenMs ?? heard;
    let reward = null;
    if (listenMs >= LISTENED_SHARE * totalMs) {
      // Claimed atomically, so two concurrent posts can't both pay.
      const claimed = await db
        .update(schema.episodeProgress)
        .set({ awarded: true })
        .where(
          and(
            eq(schema.episodeProgress.userId, u.id),
            eq(schema.episodeProgress.readerId, reader.id),
            eq(schema.episodeProgress.week, week),
            eq(schema.episodeProgress.awarded, false),
          ),
        )
        .returning({ week: schema.episodeProgress.week });
      if (claimed.length) reward = await award(u.id, XP.episodeListen, "episode");
    }
    return c.json({ listenMs, award: reward });
  });
