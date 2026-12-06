import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { websocket } from "@hono/bun";
import { eq, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { dayKey, startOfDay } from "../server/lib/time";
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
const EMAILS = { student: "kmp-student@student.windesheim.nl", admin: "kmp-admin@windesheim.nl" };
const cookies = { student: "", admin: "" };

const day = 24 * 3600 * 1000;
/** Amsterdam midnight `n` days from today (noon offset keeps DST days exact). */
const midnight = (n = 0) => startOfDay(new Date(startOfDay().getTime() + n * day + 12 * 3600e3)).getTime();
const RS = ["kmp-r1", "kmp-r2", "kmp-r3"]; // r2 is unpublished, r3 has no questions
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
  db.insert(schema.lesson).values([les("kmp-l1", RS[0]!, "ready"), les("kmp-l1p", RS[0]!, "pending"), les("kmp-l2", RS[1]!, "ready"), les("kmp-l3", RS[2]!, "ready")]).run();
  for (let i = 0; i < 12; i++) q(`kmp-a${i}`, "kmp-l1", "mc", mc4, "analyseren");
  q("kmp-u0", "kmp-l1", "mc", mc4);
  q("kmp-m3", "kmp-l1", "mc", mc3, "analyseren");
  q("kmp-tf", "kmp-l1", "tf", { type: "tf", answer: true, explanation: "e" }, "analyseren");
  q("kmp-pend", "kmp-l1p", "mc", mc4, "ontwerpen");
  q("kmp-r2q", "kmp-l2", "mc", mc4, "ontwerpen");
  db.insert(schema.question).values(qs.map((x) => ({ ...x, prompt: x.id }))).run();
  kmId = "kmp-km";
  db.insert(schema.kennismeting).values({ id: kmId, name: "KM V", date: midnight(2) }).run();
  db.insert(schema.kennismetingReader).values([
    { kmId, readerId: RS[0]!, questions: 5, position: 0, dpdSubject: "Infrastructuur" },
    { kmId, readerId: RS[1]!, questions: 40, position: 1, dpdSubject: "Software" },
    { kmId, readerId: RS[2]!, questions: 10, position: 2, dpdSubject: "Xylofoon" },
  ]).run();
});

afterAll(() => {
  db.delete(schema.kmDay).where(eq(schema.kmDay.userId, uid("student"))).run();
  db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, kmId)).run();
  db.delete(schema.reader).where(inArray(schema.reader.id, RS)).run();
  server.stop(true);
  logSpy.mockRestore();
  resetEmailGate();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
});


const uid = (who: keyof typeof EMAILS) => db.select().from(schema.user).where(eq(schema.user.email, EMAILS[who])).get()!.id;
const post = (who: keyof typeof cookies, path: string, body: unknown) =>
  fetch(`${base}/api${path}`, { method: "POST", headers: { cookie: cookies[who], "content-type": "application/json" }, body: JSON.stringify(body) });
const practice = async (who: keyof typeof cookies, body: unknown) => {
  const r = await post(who, "/km/practice", body);
  return { status: r.status, json: (await r.json()) as any };
};
const check = (who: keyof typeof cookies, sessionId: string, qid: string, answer: number) => post(who, `/questions/${qid}/check`, { sessionId, answer });
const finish = async (who: keyof typeof cookies, sessionId: string) => {
  const r = await post(who, `/km/practice/${sessionId}/finish`, {});
  return { status: r.status, json: (await r.json()) as any };
};
const A = Array.from({ length: 12 }, (_, i) => `kmp-a${i}`);
const resetDay = () => {
  db.delete(schema.kmDay).where(eq(schema.kmDay.userId, uid("student"))).run();
  db.delete(schema.questionResult).where(eq(schema.questionResult.userId, uid("student"))).run();
};

describe("POST /km/practice", () => {
  test("requires login and validates input", async () => {
    expect((await fetch(`${base}/api/km/practice`, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await practice("student", { kind: "nope" })).status).toBe(400);
  });

  test("each kind returns only KM questions of visible readers, without answers", async () => {
    resetDay();
    const cell = await practice("student", { kind: "cell", readerId: RS[0], activity: "analyseren" });
    expect(cell.status).toBe(200);
    expect(cell.json.title).toBe("Infrastructuur · Analyseren");
    expect(cell.json.questions.map((x: any) => x.id).sort()).toEqual([...A].sort());
    const x = cell.json.questions[0];
    expect(Object.keys(x).sort()).toEqual(["activity", "id", "lessonCode", "options", "pages", "prompt", "readerId"]);
    expect(x.options).toEqual(["a", "b", "c", "d"]);
    expect(x.lessonCode).toBe("kmp-l1");
    expect(x.pages).toEqual([1, 2]);

    const reader = await practice("student", { kind: "reader", readerId: RS[0] });
    expect(reader.json.questions.map((q: any) => q.id).sort()).toEqual([...A, "kmp-u0"].sort());
    expect(reader.json.title).toBe("Infrastructuur");

    const proefStudent = await practice("student", { kind: "proef" });
    const ids = proefStudent.json.questions.map((q: any) => q.id);
    expect(ids.some((id: string) => id === "kmp-r2q" || id === "kmp-pend" || id === "kmp-m3" || id === "kmp-tf")).toBe(false);
    const admin = await practice("admin", { kind: "reader", readerId: RS[1] });
    expect(admin.json.questions.map((q: any) => q.id)).toEqual(["kmp-r2q"]);
  });

  test("hidden or foreign readers and empty kinds give 400 EMPTY", async () => {
    for (const body of [
      { kind: "reader", readerId: RS[1] },
      { kind: "reader", readerId: "nope" },
      { kind: "cell", readerId: RS[1], activity: "ontwerpen" },
      { kind: "cell", readerId: RS[0], activity: "realiseren" },
      { kind: "reader", readerId: RS[2] },
      { kind: "weak" },
      { kind: "wrong" },
    ]) {
      const r = await practice("student", body);
      expect([r.status, r.json.error]).toEqual([400, "EMPTY"]);
    }
  });

  test("Proef-KM takes min(questions, available) per reader", async () => {
    const r = await practice("student", { kind: "proef" });
    // reader 0: min(5, 13) = 5; reader 1 hidden; reader 2 has none
    expect(r.json.title).toBe("Proef kennismeting");
    expect(r.json.questions.filter((q: any) => q.readerId === RS[0])).toHaveLength(5);
    expect(r.json.questions).toHaveLength(5);
    const a = await practice("admin", { kind: "proef" });
    expect(a.json.questions.filter((q: any) => q.readerId === RS[1])).toHaveLength(1);
  });

  test("Proef-KM goes by section: readers in position order, shuffled only within a section", async () => {
    // Reader 3 becomes the first section (position 0), reader 1 the second; it has 3 questions, wants 10.
    db.insert(schema.question).values(["kmp-b0", "kmp-b1", "kmp-b2"].map((id) => ({ id, lessonId: "kmp-l3", type: "mc" as const, data: mc4, activity: "ontwerpen" as const, prompt: id }))).run();
    const pos = (readerId: string, position: number) =>
      db.update(schema.kennismetingReader).set({ position }).where(eq(schema.kennismetingReader.readerId, readerId)).run();
    pos(RS[2]!, 0);
    pos(RS[0]!, 1);
    pos(RS[1]!, 2);
    try {
      for (let i = 0; i < 10; i++) {
        const r = await practice("student", { kind: "proef" });
        const order = r.json.questions.map((x: any) => x.readerId);
        expect(order).toEqual([RS[2], RS[2], RS[2], RS[0], RS[0], RS[0], RS[0], RS[0]]);
        expect(r.json.questions.slice(0, 3).map((x: any) => x.id).sort()).toEqual(["kmp-b0", "kmp-b1", "kmp-b2"]);
      }
      // The hidden reader 2 contributes no section for a student, but does for an admin (position 2, last).
      const a = await practice("admin", { kind: "proef" });
      expect(a.json.questions.map((x: any) => x.readerId)).toEqual([RS[2], RS[2], RS[2], RS[0], RS[0], RS[0], RS[0], RS[0], RS[1]]);
    } finally {
      pos(RS[0]!, 0);
      pos(RS[1]!, 1);
      pos(RS[2]!, 2);
      db.delete(schema.question).where(inArray(schema.question.id, ["kmp-b0", "kmp-b1", "kmp-b2"])).run();
    }
  });

  test("ids must all be KM questions", async () => {
    expect((await practice("student", { kind: "ids", ids: ["kmp-a0", "kmp-m3"] })).status).toBe(400);
    expect((await practice("student", { kind: "ids", ids: ["kmp-a0", "kmp-r2q"] })).status).toBe(400);
    const ok = await practice("student", { kind: "ids", ids: ["kmp-a0", "kmp-a1"] });
    expect(ok.status).toBe(200);
    expect(ok.json.title).toBe("Foute vragen van deze ronde");
    expect(ok.json.questions.map((q: any) => q.id).sort()).toEqual(["kmp-a0", "kmp-a1"]);
  });

  test("wrong returns exactly the questions with lastCorrect = false", async () => {
    resetDay();
    const s = (await practice("student", { kind: "ids", ids: ["kmp-a0", "kmp-a1", "kmp-a2"] })).json.sessionId;
    expect((await check("student", s, "kmp-a0", 0)).status).toBe(200); // correct
    await check("student", s, "kmp-a1", 1); // wrong
    await check("student", s, "kmp-a2", 2); // wrong
    const w = await practice("student", { kind: "wrong" });
    expect(w.json.title).toBe("Foute vragen");
    expect(w.json.questions.map((q: any) => q.id).sort()).toEqual(["kmp-a1", "kmp-a2"]);
    await finish("student", s);
  });

  test("weak: cells with enough answers under 75% correct", async () => {
    resetDay();
    const s = (await practice("student", { kind: "ids", ids: A.slice(0, 3) })).json.sessionId;
    for (const id of A.slice(0, 3)) await check("student", s, id, 1);
    await finish("student", s);
    const w = await practice("student", { kind: "weak" });
    expect(w.status).toBe(200);
    expect(w.json.title).toBe("Zwakke punten");
    expect(w.json.questions).toHaveLength(12);
  });
});

describe("finish", () => {
  test("checks write question_result; finish awards 10 per correct, then 400", async () => {
    resetDay();
    const uId = uid("student");
    const xpOf = () => db.select().from(schema.userStats).where(eq(schema.userStats.userId, uId)).get()?.xp ?? 0;
    const xpBefore = xpOf();
    const s = (await practice("student", { kind: "ids", ids: A.slice(0, 6) })).json.sessionId;
    for (const [i, id] of A.slice(0, 6).entries()) {
      const r = await check("student", s, id, i < 4 ? 0 : 1);
      expect(((await r.json()) as any).correct).toBe(i < 4);
    }
    const qr = db.select().from(schema.questionResult).where(eq(schema.questionResult.userId, uId)).all();
    expect(qr).toHaveLength(6);
    const f = await finish("student", s);
    expect(f.json).toEqual({ answered: 6, correct: 4, xp: 40 });
    expect(xpOf() - xpBefore).toBe(40);
    const day = db.select().from(schema.kmDay).where(eq(schema.kmDay.userId, uId)).get()!;
    expect([day.answered, day.correct, day.xp]).toEqual([6, 4, 40]);
    expect((await finish("student", s)).status).toBe(400);
  });

  test("another user's session gives 400 and survives", async () => {
    const s = (await practice("student", { kind: "ids", ids: ["kmp-a0"] })).json.sessionId;
    expect((await finish("admin", s)).status).toBe(400);
    expect((await check("admin", s, "kmp-a0", 0)).status).toBe(400);
    expect((await finish("student", s)).status).toBe(200);
  });

  test("a new KM session drops the user's previous KM session only", async () => {
    const lesson = (await (await fetch(`${base}/api/lessons/kmp-l1/quiz`, { headers: { cookie: cookies.student } })).json()) as any;
    const first = (await practice("student", { kind: "ids", ids: ["kmp-a0"] })).json.sessionId;
    const others = (await practice("admin", { kind: "ids", ids: ["kmp-a0"] })).json.sessionId;
    const second = (await practice("student", { kind: "ids", ids: ["kmp-a1"] })).json.sessionId;
    expect((await finish("student", first)).json).toEqual({ error: "NO_SESSION" });
    expect((await finish("student", second)).status).toBe(200);
    expect((await finish("admin", others)).status).toBe(200);
    // The lesson quiz started before is untouched.
    expect((await post("student", "/lessons/kmp-l1/quiz/submit", { sessionId: lesson.sessionId })).status).toBe(200);
  });

  test("a KM session cannot be submitted as a lesson quiz", async () => {
    const s = (await practice("student", { kind: "ids", ids: ["kmp-a0"] })).json.sessionId;
    expect((await post("student", "/lessons/kmp-l1/quiz/submit", { sessionId: s })).status).toBe(400);
    expect((await finish("student", s)).status).toBe(200);
  });

  test("zero answers: nothing awarded, session gone", async () => {
    resetDay();
    const s = (await practice("student", { kind: "ids", ids: ["kmp-a0"] })).json.sessionId;
    expect((await finish("student", s)).json).toEqual({ answered: 0, correct: 0, xp: 0 });
    expect((await finish("student", s)).status).toBe(400);
    expect(db.select().from(schema.kmDay).where(eq(schema.kmDay.userId, uid("student"))).get()).toBeUndefined();
  });

  test("daily cap: with 98 answered and 4 correct the XP is 22", async () => {
    resetDay();
    const uId = uid("student");
    db.insert(schema.kmDay).values({ userId: uId, day: dayKey(), answered: 98, correct: 50, xp: 500 }).run();
    const s = (await practice("student", { kind: "ids", ids: A.slice(0, 4) })).json.sessionId;
    for (const id of A.slice(0, 4)) await check("student", s, id, 0);
    expect((await finish("student", s)).json).toEqual({ answered: 4, correct: 4, xp: 22 });
    const day = db.select().from(schema.kmDay).where(eq(schema.kmDay.userId, uId)).get()!;
    expect([day.answered, day.correct, day.xp]).toEqual([102, 54, 522]);
  });

  test("no active KM gives 404 NO_KM", async () => {
    const kms = db.select().from(schema.kennismeting).all();
    const readers = db.select().from(schema.kennismetingReader).all();
    db.delete(schema.kennismeting).run();
    try {
      const r = await practice("student", { kind: "proef" });
      expect([r.status, r.json.error]).toEqual([404, "NO_KM"]);
    } finally {
      db.insert(schema.kennismeting).values(kms).run();
      db.insert(schema.kennismetingReader).values(readers).run();
    }
  });
});
