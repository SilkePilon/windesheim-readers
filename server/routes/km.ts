import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { activeKm, getKmSettings, kmCards, kmQuestionIds, kmView } from "../lib/km";
import { DpdError, normalizeDpdLink } from "../lib/dpd";
import { clearDpd, dpdClient, loadDpdResults, saveDpdResults } from "../lib/dpd-import";
import { reportDpdChanged } from "../lib/feedback-store";
import { tooManyRequests, type RateLimitMiddleware } from "../lib/rate-limit";
import { visibleReader } from "../lib/visibility";
import { shuffle } from "../lib/answers";
import { dayKey } from "../lib/time";
import { limits } from "../limits";
import * as input from "../lib/input";
import { requireUser, type AppEnv } from "../middleware";
import { award, createQuizSession, deleteQuizSession, getQuizSession } from "./learn";
import { dailyFactor, ACTIVITY_NAME, type Activity } from "../../shared/km";
import { XP } from "../../shared/game";
import type { QuestEvent } from "../../shared/quests";

type KmQ = { id: string; readerId: string; activity: Activity | null };

/** Counts a hit on one of the DPD limits (run inline, after validation); the 429 response, or null to go on. */
function overLimit(c: Context, mw: RateLimitMiddleware, key: string): Response | null {
  if (env.rateLimitDisabled) return null;
  const r = mw.limiter.hit(key);
  return r.ok ? null : tooManyRequests(c, r.retryAfterMs / 1000);
}

/**
 * The answer to a failed DPD call. Logs a fixed line with the error kind only: never the error
 * itself, whose message or cause may hold DPD's text. A changed DPD page also tells the admins.
 * "empty" (no Kennismeting in DPD's newest semester yet) is 409: DPD is fine, there is just
 * nothing to fetch, so it is neither reported nor stored (earlier rows stay).
 */
function dpdFailed(c: Context, step: "request" | "import", e: unknown) {
  const kind = e instanceof DpdError ? e.kind : "error";
  console.warn(`[dpd] ${step} failed: ${kind}`);
  if (kind === "empty" && step === "import") return c.json({ error: "empty" }, 409);
  if (kind === "changed") {
    reportDpdChanged();
    return c.json({ error: "changed" }, 503);
  }
  if (kind === "expired" && step === "import") return c.json({ error: "expired" }, 410);
  return c.json({ error: "unavailable" }, 502);
}

const dpdDisabled = (c: Context) => c.json({ error: "DISABLED" }, 503);

/**
 * The answer when a DPD write fails. A DB error's message lists the query's params (the DPD
 * address, scores), so the routes catch it before app.onError: only a fixed line is logged.
 */
function dpdStoreFailed(c: Context) {
  console.error("[dpd] store failed");
  return c.json({ error: "INTERNAL" }, 500);
}

export const km = new Hono<AppEnv>()
  .use(requireUser)
  .get("/km", async (c) => c.json(await kmView(c.get("user"))))

  /** Asks DPD to email a login link to a Windesheim address (always `ok`, whatever DPD knows of it). */
  .post("/km/dpd/request", async (c) => {
    const u = c.get("user");
    const { email } = input.dpdRequest.parse(await c.req.json());
    if (!getKmSettings().dpdImport) return dpdDisabled(c);
    const emailKey = `e:${new Bun.CryptoHasher("sha256").update(email).digest("hex")}`;
    const limited = overLimit(c, limits.dpdRequest, `u:${u.id}`) ?? overLimit(c, limits.dpdRequestEmail, emailKey);
    if (limited) return limited;
    try {
      db.update(schema.user).set({ dpdEmail: email }).where(eq(schema.user.id, u.id)).run();
    } catch {
      return dpdStoreFailed(c);
    }
    try {
      await dpdClient.requestDpdLink(email);
    } catch (e) {
      return dpdFailed(c, "request", e);
    }
    return c.json({ ok: true });
  })

  /** Signs in to DPD with the pasted link (used once, never stored) and replaces the user's scores. */
  .post("/km/dpd/import", async (c) => {
    const u = c.get("user");
    const link = normalizeDpdLink(input.dpdImport.parse(await c.req.json()).link);
    if (!link) return c.json({ error: "BAD_LINK" }, 400);
    if (!getKmSettings().dpdImport) return dpdDisabled(c);
    const limited = overLimit(c, limits.dpdImport, `u:${u.id}`);
    if (limited) return limited;
    let kms;
    try {
      kms = await dpdClient.fetchDpdResults(link);
    } catch (e) {
      return dpdFailed(c, "import", e);
    }
    let stored;
    try {
      saveDpdResults(u.id, kms, new Date());
      stored = loadDpdResults(u.id);
    } catch {
      return dpdStoreFailed(c);
    }
    return c.json(stored ?? { fetchedAt: Date.now(), kms: [] });
  })

  /** Deletes the user's DPD scores and address. */
  .delete("/km/dpd", (c) => {
    try {
      clearDpd(c.get("user").id);
    } catch {
      return dpdStoreFailed(c);
    }
    return c.json({ ok: true });
  })

  /** The reader's exam summary; served whenever one exists (a failed regeneration keeps the old text). */
  .get("/readers/:id/exam-summary", async (c) => {
    const id = c.req.param("id");
    if (!(await visibleReader(c.get("user"), id))) return c.json({ error: "NOT_FOUND" }, 404);
    const row = db.select().from(schema.readerSummary).where(eq(schema.readerSummary.readerId, id)).get();
    if (!row?.markdown) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({ markdown: row.markdown, generatedAt: row.generatedAt });
  })

  .get("/km/cards", async (c) => {
    const active = activeKm();
    if (!active) return c.json({ error: "NO_KM" }, 404);
    const readerId = c.req.query("readerId") || undefined;
    return c.json({ cards: kmCards(c.get("user"), active, { readerId, unknown: c.req.query("filter") === "unknown" }) });
  })

  .post("/km/practice", limits.writes, async (c) => {
    const u = c.get("user");
    const body = input.kmPractice.parse(await c.req.json());
    const active = activeKm();
    if (!active) return c.json({ error: "NO_KM" }, 404);
    const all = await kmQuestionIds(u, active, {});
    const subject = (readerId: string) =>
      db.select({ s: schema.kennismetingReader.dpdSubject }).from(schema.kennismetingReader)
        .where(and(eq(schema.kennismetingReader.kmId, active.id), eq(schema.kennismetingReader.readerId, readerId))).get()?.s ?? "";

    let picked: KmQ[] = [];
    let title = "";
    switch (body.kind) {
      case "proef": {
        title = "Proef kennismeting";
        // Like the real test: one section per subject in `position` order, shuffled only within a section.
        const kr = db.select().from(schema.kennismetingReader).where(eq(schema.kennismetingReader.kmId, active.id))
          .orderBy(asc(schema.kennismetingReader.position), asc(schema.kennismetingReader.readerId)).all();
        for (const r of kr) picked.push(...shuffle(all.filter((q) => q.readerId === r.readerId)).slice(0, r.questions));
        break;
      }
      case "cell":
        picked = all.filter((q) => q.readerId === body.readerId && q.activity === body.activity);
        if (picked.length) title = `${subject(body.readerId)} · ${ACTIVITY_NAME[body.activity]}`;
        break;
      case "reader":
        picked = all.filter((q) => q.readerId === body.readerId);
        if (picked.length) title = subject(body.readerId);
        break;
      case "weak": {
        title = "Zwakke punten";
        const weak = (await kmView(u)).weak.cells;
        picked = all.filter((q) => weak.some((w) => w.readerId === q.readerId && w.activity === q.activity));
        break;
      }
      case "wrong": {
        title = "Foute vragen";
        const wrong = db.select({ id: schema.questionResult.questionId }).from(schema.questionResult)
          .where(and(eq(schema.questionResult.userId, u.id), eq(schema.questionResult.lastCorrect, false), inArray(schema.questionResult.questionId, all.map((q) => q.id)))).all();
        const w = new Set(wrong.map((r) => r.id));
        picked = all.filter((q) => w.has(q.id));
        break;
      }
      case "ids": {
        title = "Foute vragen van deze ronde";
        const byId = new Map(all.map((q) => [q.id, q]));
        const ids = [...new Set(body.ids)];
        if (ids.some((id) => !byId.has(id))) return c.json({ error: "NOT_KM" }, 400);
        picked = ids.map((id) => byId.get(id)!);
        break;
      }
    }
    if (!picked.length) return c.json({ error: "EMPTY" }, 400);
    if (body.kind !== "proef") picked = shuffle(picked);

    const rows = db
      .select({ q: schema.question, code: schema.lesson.code, start: schema.lesson.startPage, end: schema.lesson.endPage })
      .from(schema.question)
      .innerJoin(schema.lesson, eq(schema.lesson.id, schema.question.lessonId))
      .where(inArray(schema.question.id, picked.map((q) => q.id)))
      .all();
    const byId = new Map(rows.map((r) => [r.q.id, r]));
    const questions = picked.map((p) => {
      const r = byId.get(p.id)!;
      const options = r.q.data.type === "mc" ? r.q.data.options : [];
      return {
        id: p.id,
        prompt: r.q.prompt,
        options,
        readerId: p.readerId,
        activity: p.activity,
        lessonCode: r.code,
        pages: [r.start, r.end] as [number, number],
      };
    });
    const sessionId = createQuizSession(u.id, null, picked.map((q) => q.id), { kmId: active.id });
    return c.json({ sessionId, title, questions });
  })

  .post("/km/practice/:sessionId/finish", limits.writes, async (c) => {
    const u = c.get("user");
    const sessionId = c.req.param("sessionId");
    const session = getQuizSession(sessionId);
    if (!session || session.userId !== u.id || !session.kmId) return c.json({ error: "NO_SESSION" }, 400);
    deleteQuizSession(sessionId);
    const results = [...session.results.entries()];
    const answered = results.length;
    if (!answered) return c.json({ answered: 0, correct: 0, xp: 0 });

    const day = dayKey();
    const before = db.select({ n: schema.kmDay.answered }).from(schema.kmDay)
      .where(and(eq(schema.kmDay.userId, u.id), eq(schema.kmDay.day, day))).get()?.n ?? 0;
    let raw = 0;
    let correct = 0;
    results.forEach(([, ok], i) => {
      if (!ok) return;
      correct++;
      raw += XP.quizCorrect * dailyFactor(before + i);
    });
    const xp = Math.round(raw);
    db.insert(schema.kmDay).values({ userId: u.id, day, answered, correct, xp })
      .onConflictDoUpdate({
        target: [schema.kmDay.userId, schema.kmDay.day],
        set: {
          answered: sql`${schema.kmDay.answered} + ${answered}`,
          correct: sql`${schema.kmDay.correct} + ${correct}`,
          xp: sql`${schema.kmDay.xp} + ${xp}`,
        },
      }).run();

    // Lesson with the most questions in the round.
    const lessons = db.select({ id: schema.question.id, lessonId: schema.question.lessonId }).from(schema.question)
      .where(inArray(schema.question.id, session.questionIds)).all();
    const tally = new Map<string, number>();
    for (const l of lessons) tally.set(l.lessonId, (tally.get(l.lessonId) ?? 0) + 1);
    const lessonId = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

    const events: QuestEvent[] = answered >= 5 && lessonId ? [{ kind: "quiz_submit", pct: correct / answered, lessonId }] : [];
    if (xp > 0 || events.length) await award(u.id, xp, "km", events, lessonId);
    return c.json({ answered, correct, xp });
  });
