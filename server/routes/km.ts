import { Hono } from "hono";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { activeKm, kmCards, kmQuestionIds, kmView } from "../lib/km";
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

export const km = new Hono<AppEnv>()
  .use(requireUser)
  .get("/km", async (c) => c.json(await kmView(c.get("user"))))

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
        const kr = db.select().from(schema.kennismetingReader).where(eq(schema.kennismetingReader.kmId, active.id)).all();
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
    picked = shuffle(picked);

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
