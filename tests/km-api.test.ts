import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { websocket } from "@hono/bun";
import { eq, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { startOfDay } from "../server/lib/time";
import { resetEmailGate } from "../server/lib/email-gate";

runMigrations();
const { app } = await import("../server/app");

let server: ReturnType<typeof Bun.serve>;
let base = "";
const saved = { header: env.clientIpHeader, disabled: env.rateLimitDisabled };
const links = new Map<string, string>();
const logSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
  const m = /\[magic-link\] (\S+)\n\s+(\S+)/.exec(String(args[0]));
  if (m) links.set(m[1]!, m[2]!);
});
let n = 0;
async function login(email: string) {
  links.delete(email);
  const ip = `198.45.${Math.floor(++n / 250)}.${n % 250}`;
  const r = await fetch(`${base}/api/auth/sign-in/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173", "x-test-ip": ip },
    body: JSON.stringify({ email, callbackURL: "/" }),
  });
  expect(r.status).toBe(200);
  const url = new URL(links.get(email)!);
  const v = await fetch(`${base}${url.pathname}${url.search}`, { redirect: "manual", headers: { "x-test-ip": ip } });
  return v.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const EMAILS = { student: "kmv-student@student.windesheim.nl", admin: "kmv-admin@windesheim.nl" };
const cookies = { student: "", admin: "" };

const get = async (who: keyof typeof cookies) => {
  const r = await fetch(`${base}/api/km`, { headers: { cookie: cookies[who] } });
  expect(r.status).toBe(200);
  return (await r.json()) as any;
};
const day = 24 * 3600 * 1000;
/** Amsterdam midnight `n` days from today (noon offset keeps DST days exact). */
const midnight = (n = 0) => startOfDay(new Date(startOfDay().getTime() + n * day + 12 * 3600e3)).getTime();
const RS = ["kmv-r1", "kmv-r2", "kmv-r3"]; // r2 is unpublished, r3 has no questions
const mc4 = { type: "mc" as const, options: ["a", "b", "c", "d"], answer: 0, explanation: "e" };
const mc3 = { type: "mc" as const, options: ["a", "b", "c"], answer: 0, explanation: "e" };
const qs: { id: string; lessonId: string; type: "mc" | "tf"; data: any; activity: any }[] = [];
const q = (id: string, lessonId: string, type: "mc" | "tf", data: any, activity: any = null) => qs.push({ id, lessonId, type, data, activity });
let kmId = "";

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  for (const who of ["student", "admin"] as const) cookies[who] = await login(EMAILS[who]);
  db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.email, EMAILS.admin)).run();
  db.insert(schema.reader).values(RS.map((id, i) => ({ id, title: `Reader ${i}`, fileName: "a.pdf", status: "ready" as const, published: i !== 1 }))).run();
  const les = (id: string, readerId: string, status: "ready" | "pending") => ({ id, readerId, code: id, title: id, week: 1, position: 0, startPage: 1, endPage: 2, status });
  db.insert(schema.lesson).values([les("kmv-l1", RS[0]!, "ready"), les("kmv-l1p", RS[0]!, "pending"), les("kmv-l2", RS[1]!, "ready"), les("kmv-l3", RS[2]!, "ready")]).run();
  for (let i = 0; i < 4; i++) q(`kmv-a${i}`, "kmv-l1", "mc", mc4, "analyseren");
  q("kmv-u0", "kmv-l1", "mc", mc4);
  q("kmv-m3", "kmv-l1", "mc", mc3, "analyseren");
  q("kmv-tf", "kmv-l1", "tf", { type: "tf", answer: true, explanation: "e" }, "analyseren");
  q("kmv-pend", "kmv-l1p", "mc", mc4, "ontwerpen");
  q("kmv-r2q", "kmv-l2", "mc", mc4, "ontwerpen");
  db.insert(schema.question).values(qs.map((x) => ({ ...x, prompt: x.id }))).run();
  kmId = "kmv-km";
  db.insert(schema.kennismeting).values({ id: kmId, name: "KM V", date: midnight(2) }).run();
  db.insert(schema.kennismetingReader).values([
    { kmId, readerId: RS[0]!, questions: 20, position: 0, dpdSubject: "Infrastructuur" },
    { kmId, readerId: RS[1]!, questions: 40, position: 1, dpdSubject: "Software" },
    { kmId, readerId: RS[2]!, questions: 10, position: 2, dpdSubject: "Xylofoon" },
  ]).run();
});

afterAll(() => {
  db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, kmId)).run();
  db.delete(schema.reader).where(inArray(schema.reader.id, RS)).run();
  server.stop(true);
  logSpy.mockRestore();
  resetEmailGate();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
});

const cellOf = (v: any, readerId: string, a: string | null) => v.cells.find((c: any) => c.readerId === readerId && c.activity === a);

describe("GET /km", () => {
  test("requires login", async () => {
    expect((await fetch(`${base}/api/km`)).status).toBe(401);
  });

  test("student sees only the published reader; admin sees both", async () => {
    const s = await get("student");
    expect(s.km).toMatchObject({ id: kmId, name: "KM V", daysTo: 2, past: false });
    expect(s.readers.map((r: any) => [r.readerId, r.subject, r.code, r.questions, r.current])).toEqual([
      [RS[0], "Infrastructuur", "IN", 20, false],
      [RS[2], "Xylofoon", "XY", 10, false],
    ]);
    expect(s.cells.every((c: any) => c.readerId !== RS[1])).toBe(true);
    const a = await get("admin");
    expect(a.readers.map((r: any) => r.readerId)).toEqual(RS);
    expect(a.readers.find((r: any) => r.current).readerId).toBe(RS[1]);
    expect(cellOf(a, RS[1]!, "ontwerpen").total).toBe(1);
    // admin also sees the pending lesson's question
    expect(cellOf(a, RS[0]!, "ontwerpen").total).toBe(1);
  });

  test("only 4-option mc in ready lessons count; untagged is a null cell; empty reader has no cells", async () => {
    const s = await get("student");
    expect(cellOf(s, RS[0]!, "analyseren")).toEqual({ readerId: RS[0], activity: "analyseren", total: 4, answered: 0, correct: 0 });
    expect(cellOf(s, RS[0]!, null)).toMatchObject({ total: 1 });
    expect(cellOf(s, RS[0]!, "ontwerpen")).toBeUndefined();
    expect(s.cells.some((c: any) => c.readerId === RS[2])).toBe(false);
    expect(s.totalQuestions).toBe(5);
    expect(s.practised).toBe(0);
  });

  test("answered/correct reflect the latest result; stats and weak cells", async () => {
    const u = db.select().from(schema.user).where(eq(schema.user.email, EMAILS.student)).get()!;
    db.insert(schema.questionResult).values([
      { userId: u.id, questionId: "kmv-a0", lastCorrect: true },
      { userId: u.id, questionId: "kmv-a1", lastCorrect: false },
      { userId: u.id, questionId: "kmv-a2", lastCorrect: false },
      { userId: u.id, questionId: "kmv-u0", lastCorrect: false },
      { userId: u.id, questionId: "kmv-m3", lastCorrect: true }, // not a KM question
    ]).run();
    const s = await get("student");
    expect(cellOf(s, RS[0]!, "analyseren")).toMatchObject({ total: 4, answered: 3, correct: 1 });
    expect(cellOf(s, RS[0]!, null)).toMatchObject({ answered: 1, correct: 0 });
    expect(s).toMatchObject({ practised: 4, lastCorrect: 1, wrong: 3, totalQuestions: 5 });
    expect(s.weak).toEqual({
      source: "practice",
      cells: [{ readerId: RS[0], activity: "analyseren", label: "IN · Analyseren", count: 4 }],
    });
    expect(s).toMatchObject({ dpd: null, dpdEmail: null, dpdImport: true, summaries: [], resume: null });
    expect(s.episodes.every((e: any) => e.episodes.length === 0)).toBe(true);
    // other users are unaffected
    expect((await get("admin")).practised).toBe(0);
  });

  test("episodes: only ready ones of visible readers, in reader order; resume is the latest unfinished", async () => {
    const u = db.select().from(schema.user).where(eq(schema.user.email, EMAILS.student)).get()!;
    const ch = (ms: number) => [{ n: 1, durationMs: ms, bytes: 1 }];
    const ep = (readerId: string, week: number, status: "ready" | "pending" | "error", ms: number, title = `T${week}`) => ({
      readerId, week, status, title, chapters: ms ? ch(ms) : [],
    });
    db.insert(schema.readerEpisode).values([
      ep(RS[0]!, 2, "ready", 600_000),
      ep(RS[0]!, 1, "ready", 300_000),
      ep(RS[0]!, 3, "pending", 0),
      ep(RS[0]!, 4, "error", 100_000),
      ep(RS[1]!, 1, "ready", 120_000), // unpublished reader
    ]).run();
    const at = (n: number) => new Date(Date.now() + n);
    const prog = (readerId: string, week: number, positionMs: number, listenMs: number, updatedAt: Date) => ({ userId: u.id, readerId, week, positionMs, listenMs, updatedAt });
    try {
      let s = await get("student");
      expect(s.episodes.map((e: any) => [e.readerId, e.episodes.map((x: any) => x.week)])).toEqual([[RS[0], [1, 2]], [RS[2], []]]);
      expect(s.episodes[0].episodes[0]).toEqual({ week: 1, title: "T1", durationSec: 300, positionMs: 0, listenMs: 0, done: false });
      expect(s.resume).toBeNull();

      db.insert(schema.episodeProgress).values([
        prog(RS[0]!, 1, 100_000, 100_000, at(-5000)),
        prog(RS[0]!, 2, 590_000, 580_000, at(0)), // finished: newest, but done
        prog(RS[0]!, 3, 5000, 5000, at(1000)), // not ready: never listed
        prog(RS[1]!, 1, 5000, 5000, at(2000)), // hidden reader
      ]).run();
      s = await get("student");
      expect(s.episodes[0].episodes.map((x: any) => [x.week, x.done])).toEqual([[1, false], [2, true]]);
      expect(s.resume).toEqual({ readerId: RS[0], week: 1 });

      // positionMs 0 is not a resume point
      db.update(schema.episodeProgress).set({ positionMs: 0 }).where(eq(schema.episodeProgress.week, 1)).run();
      expect((await get("student")).resume).toBeNull();

      const a = await get("admin");
      expect(a.episodes.map((e: any) => [e.readerId, e.episodes.length])).toEqual([[RS[0], 2], [RS[1], 1], [RS[2], 0]]);
      expect(a.resume).toBeNull();
    } finally {
      db.delete(schema.readerEpisode).where(inArray(schema.readerEpisode.readerId, RS)).run();
      db.delete(schema.episodeProgress).where(eq(schema.episodeProgress.userId, u.id)).run();
    }
  });

  test("kmQuestionIds filters by reader and activity", async () => {
    const { kmQuestionIds } = await import("../server/lib/km");
    const u = { id: "x", role: "user" };
    expect((await kmQuestionIds(u, { id: kmId }, {})).length).toBe(5);
    const ana = await kmQuestionIds(u, { id: kmId }, { readerId: RS[0]!, activity: "analyseren" });
    expect(ana.map((x) => x.id).sort()).toEqual(["kmv-a0", "kmv-a1", "kmv-a2", "kmv-a3"]);
    expect(ana[0]).toMatchObject({ readerId: RS[0], activity: "analyseren" });
  });

  test("past KM sets past; no KM gives the full empty shape", async () => {
    db.update(schema.kennismeting).set({ date: midnight(-3) }).where(eq(schema.kennismeting.id, kmId)).run();
    const p = await get("student");
    expect(p.km).toMatchObject({ past: true, daysTo: -3 });
    db.update(schema.kennismeting).set({ date: midnight() }).where(eq(schema.kennismeting.id, kmId)).run();
    expect((await get("student")).km).toMatchObject({ daysTo: 0, past: false });
    db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, kmId)).run();
    const n = await get("student");
    expect(n).toMatchObject({ km: null, readers: [], cells: [], wrong: 0, practised: 0, totalQuestions: 0, weak: { cells: [] } });
  });
});
