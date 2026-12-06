import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { websocket } from "@hono/bun";
import { eq, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { resetEmailGate } from "../server/lib/email-gate";

runMigrations();
const { app } = await import("../server/app");
const { startExamSummary, summaryJobDone, summaryStatus, summaryIsStale, trimLessonTexts } = await import("../server/ai/exam-summary");

let server: ReturnType<typeof Bun.serve>;
let base = "";
const saved = { header: env.clientIpHeader, disabled: env.rateLimitDisabled, stub: process.env.AI_STUB };
const links = new Map<string, string>();
const logSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
  const m = /\[magic-link\] (\S+)\n\s+(\S+)/.exec(String(args[0]));
  if (m) links.set(m[1]!, m[2]!);
});
let n = 0;
async function login(email: string) {
  links.delete(email);
  const ip = `198.44.${Math.floor(++n / 250)}.${n % 250}`;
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
const EMAILS = { student: "es-student@student.windesheim.nl", admin: "es-admin@windesheim.nl" };
const cookies = { student: "", admin: "" };
const call = (who: keyof typeof cookies, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  fetch(`${base}/api/admin${path}`, {
    method,
    headers: { cookie: cookies[who], ...(body === undefined ? {} : { "content-type": "application/json", origin: "http://localhost:5173" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });


const R = "es-reader";
const R2 = "es-empty";
const R3 = "es-unpub";
const stud = (path: string) => fetch(`${base}/api${path}`, { headers: { cookie: cookies.student } });
const row = () => db.select().from(schema.readerSummary).where(eq(schema.readerSummary.readerId, R)).get()!;

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  process.env.AI_STUB = "1";
  for (const who of ["student", "admin"] as const) cookies[who] = await login(EMAILS[who]);
  db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.email, EMAILS.admin)).run();
  db.insert(schema.reader).values([
    { id: R, title: "R", fileName: "a.pdf", status: "ready", published: true },
    { id: R2, title: "Leeg", fileName: "b.pdf", status: "ready", published: true },
    { id: R3, title: "Verborgen", fileName: "c.pdf", status: "ready", published: false },
  ]).run();
  const les = (id: string, readerId: string, position: number) =>
    ({ id, readerId, code: `1.${position}`, title: `Les ${position}`, week: 1, position, startPage: 1, endPage: 2, status: "ready" as const, generatedAt: new Date(1000) });
  db.insert(schema.lesson).values([les("es-L1", R, 0), les("es-L2", R, 1), les("es-L3", R3, 0)]).run();
});

afterAll(() => {
  db.delete(schema.reader).where(inArray(schema.reader.id, [R, R2, R3])).run();
  server.stop(true);
  logSpy.mockRestore();
  resetEmailGate();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
  if (saved.stub === undefined) delete process.env.AI_STUB;
  else process.env.AI_STUB = saved.stub;
});

describe("exam summary", () => {
  test("generation stores a ready summary with the required headings; a second start while running is refused", async () => {
    expect(startExamSummary(R)).toBe(true);
    expect(startExamSummary(R)).toBe(false);
    expect((await summaryStatus(R))!.status).toBe("generating");
    await summaryJobDone(R);
    const r = row();
    expect(r.status).toBe("ready");
    expect(r.markdown).toContain("## In het kort");
    expect(r.markdown).toContain("## Verwarbaar");
    expect(r.provider).toBe("stub");
    expect(await summaryStatus(R)).toMatchObject({ status: "ready", error: null, stale: false });
  });

  test("english readers get english headings", async () => {
    db.update(schema.reader).set({ language: "en" }).where(eq(schema.reader.id, R)).run();
    startExamSummary(R);
    await summaryJobDone(R);
    expect(row().markdown).toContain("## In short");
    expect(row().markdown).toContain("## Easily confused");
    db.update(schema.reader).set({ language: "nl" }).where(eq(schema.reader.id, R)).run();
    startExamSummary(R);
    await summaryJobDone(R);
  });

  test("regenerating, adding or removing a lesson makes the summary stale", async () => {
    db.update(schema.lesson).set({ generatedAt: new Date(2000) }).where(eq(schema.lesson.id, "es-L1")).run();
    expect((await summaryStatus(R))!.stale).toBe(true);
    startExamSummary(R);
    await summaryJobDone(R);
    expect((await summaryStatus(R))!.stale).toBe(false);
    db.update(schema.lesson).set({ status: "error" }).where(eq(schema.lesson.id, "es-L2")).run();
    expect((await summaryStatus(R))!.stale).toBe(true);
    db.update(schema.lesson).set({ status: "ready" }).where(eq(schema.lesson.id, "es-L2")).run();
    expect((await summaryStatus(R))!.stale).toBe(false);
  });

  test("summaryIsStale ignores order", () => {
    const snap = [{ id: "a", generatedAt: 1 }, { id: "b", generatedAt: 2 }];
    expect(summaryIsStale({ sourceSnapshot: snap }, [{ id: "b", generatedAt: 2 }, { id: "a", generatedAt: 1 }])).toBe(false);
    expect(summaryIsStale({ sourceSnapshot: null }, [{ id: "a", generatedAt: 1 }])).toBe(true);
  });

  test("a failing run sets the error and keeps the previous markdown", async () => {
    const before = row().markdown;
    const spy = spyOn(console, "error").mockImplementation(() => {});
    startExamSummary(R, { generate: async () => { throw new Error("model down"); } });
    await summaryJobDone(R);
    spy.mockRestore();
    expect(row()).toMatchObject({ status: "error", error: "model down", markdown: before });
    const r = await stud(`/readers/${R}/exam-summary`);
    expect(r.status).toBe(200);
    expect((await r.json()).markdown).toBe(before);
  });

  test("a reader without ready lessons fails with a clear error", async () => {
    const spy = spyOn(console, "error").mockImplementation(() => {});
    expect(startExamSummary(R2)).toBe(true);
    await summaryJobDone(R2);
    spy.mockRestore();
    expect(await summaryStatus(R2)).toMatchObject({ status: "error", error: "Geen klare lessen" });
  });

  test("the generator's output goes through readerWording", async () => {
    startExamSummary(R, { generate: async () => ({ markdown: "## In het kort\n\nVolgens de brontekst is dit zo.\n\n## Verwarbaar\n- x", provider: "p", model: "m" }) });
    await summaryJobDone(R);
    expect(row().markdown).toContain("de reader");
    expect(row().markdown).not.toContain("brontekst");
  });

  test("headings with extra words or an H1 fail the job and keep the old markdown", async () => {
    const before = row().markdown;
    const spy = spyOn(console, "error").mockImplementation(() => {});
    startExamSummary(R, { generate: async () => ({ markdown: "## In het kort (5-8 punten)\n- x\n\n## Verwarbaar\n- y", provider: "p", model: "m" }) });
    await summaryJobDone(R);
    expect(row()).toMatchObject({ status: "error", markdown: before });
    expect(row().error).toContain("## In het kort");
    startExamSummary(R, { generate: async () => ({ markdown: "# Titel\n## In het kort\n- x\n\n## Verwarbaar\n- y", provider: "p", model: "m" }) });
    await summaryJobDone(R);
    spy.mockRestore();
    expect(row().error).toContain("H1");
    expect(row().markdown).toBe(before);
  });

  test("a throwing upsert does not leave the reader locked", () => {
    expect(() => startExamSummary("es-no-such-reader")).toThrow();
    expect(() => startExamSummary("es-no-such-reader")).toThrow(); // not "false": the lock was never taken
  });

  test("trimLessonTexts drops whole lessons from the end", () => {
    const out = trimLessonTexts([{ text: "a".repeat(40) }, { text: "b".repeat(40) }, { text: "c" }], 60);
    expect(out.map((l) => l.text.length)).toEqual([40, 0, 0]);
  });
});

describe("exam summary routes", () => {
  test("admin routes: 403 for students, 404 unknown, GET null without a row, POST 202 then 409", async () => {
    expect((await call("student", `/readers/${R}/summary`)).status).toBe(403);
    expect((await call("admin", "/readers/nope/summary")).status).toBe(404);
    expect((await call("admin", "/readers/nope/summary", {})).status).toBe(404);
    const g = await call("admin", `/readers/${R3}/summary`);
    expect(g.status).toBe(200);
    expect(await g.json()).toBeNull();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    startExamSummary(R, { generate: async () => (await gate, { markdown: "## In het kort\n- x", provider: "p", model: "m" }) });
    expect((await call("admin", `/readers/${R}/summary`, {})).status).toBe(409);
    expect((await (await call("admin", `/readers/${R}/summary`)).json()).status).toBe("generating");
    release();
    await summaryJobDone(R);
    expect((await call("admin", `/readers/${R}/summary`, {})).status).toBe(202);
    await summaryJobDone(R);
    expect((await (await call("admin", `/readers/${R}/summary`)).json()).status).toBe("ready");
  });

  test("students get the markdown for a visible reader, 404 for unpublished or missing summaries", async () => {
    const ok = await stud(`/readers/${R}/exam-summary`);
    expect(ok.status).toBe(200);
    const j = await ok.json();
    expect(j.markdown).toContain("## In het kort");
    expect(Number.isNaN(Date.parse(j.generatedAt))).toBe(false);
    startExamSummary(R3);
    await summaryJobDone(R3);
    expect((await stud(`/readers/${R3}/exam-summary`)).status).toBe(404);
    expect((await call("admin", `/readers/${R3}/summary`)).status).toBe(200);
    expect((await stud(`/readers/${R2}/exam-summary`)).status).toBe(404);
  });
});
