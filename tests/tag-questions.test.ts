import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { websocket } from "@hono/bun";
import { eq, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { resetEmailGate } from "../server/lib/email-gate";
import { ACTIVITIES } from "../shared/km";

runMigrations();
const { app } = await import("../server/app");
const { startTagging, tagJobDone, tagStatus } = await import("../server/ai/tag-questions");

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
  const ip = `198.43.${Math.floor(++n / 250)}.${n % 250}`;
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
const EMAILS = { student: "tg-student@student.windesheim.nl", admin: "tg-admin@windesheim.nl" };
const cookies = { student: "", admin: "" };
const call = (who: keyof typeof cookies, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  fetch(`${base}/api/admin${path}`, {
    method,
    headers: { cookie: cookies[who], ...(body === undefined ? {} : { "content-type": "application/json", origin: "http://localhost:5173" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const R = "tg-reader";
const L = "tg-L1";
const ids = Array.from({ length: 45 }, (_, i) => `tg-q${i}`);
const activities = () => db.select({ id: schema.question.id, a: schema.question.activity }).from(schema.question).where(inArray(schema.question.id, ids)).all();

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  process.env.AI_STUB = "1";
  for (const who of ["student", "admin"] as const) cookies[who] = await login(EMAILS[who]);
  db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.email, EMAILS.admin)).run();
  db.insert(schema.reader).values({ id: R, title: "R", fileName: "a.pdf", status: "ready", published: true }).run();
  db.insert(schema.lesson).values({ id: L, readerId: R, code: "1.1", title: "Les", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
  db.insert(schema.question)
    .values(
      ids.map((id, i) => ({
        id,
        lessonId: L,
        type: i % 2 ? ("open" as const) : ("mc" as const),
        prompt: `Vraag ${i}`,
        data: i % 2 ? { type: "open" as const, modelAnswer: "m", rubric: ["p"] } : { type: "mc" as const, options: ["a", "b", "c", "d"], answer: 0, explanation: "e" },
      })),
    )
    .run();
});

afterAll(() => {
  db.delete(schema.reader).where(eq(schema.reader.id, R)).run();
  server.stop(true);
  logSpy.mockRestore();
  resetEmailGate();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
  if (saved.stub === undefined) delete process.env.AI_STUB;
  else process.env.AI_STUB = saved.stub;
});

describe("tag questions", () => {
  test("tags every question; a second start while running is refused", async () => {
    expect(startTagging(R, {})).toBe(true);
    expect(startTagging(R, {})).toBe(false);
    expect((await tagStatus(R)).running).toBe(true);
    await tagJobDone(R);
    const rows = activities();
    expect(rows.every((r) => ACTIVITIES.includes(r.a!))).toBe(true);
    expect(await tagStatus(R)).toEqual({ tagged: 45, total: 45, running: false, error: null });
  });

  test("all:false leaves tagged questions alone, all:true overwrites", async () => {
    db.update(schema.question).set({ activity: "ontwerpen" }).where(eq(schema.question.id, ids[0]!)).run();
    startTagging(R, { all: false });
    await tagJobDone(R);
    expect(activities().find((r) => r.id === ids[0])!.a).toBe("ontwerpen");
    startTagging(R, { all: true });
    await tagJobDone(R);
    expect(activities().find((r) => r.id === ids[0])!.a).toBe("analyseren");
  });

  test("unknown ids from the model are ignored; untagged ones get the tag", async () => {
    db.update(schema.question).set({ activity: null }).where(inArray(schema.question.id, ids)).run();
    startTagging(R, {}, { generate: async (items) => [{ id: "nope", activity: "adviseren" }, { id: items[0]!.id, activity: "realiseren" }] });
    await tagJobDone(R);
    const rows = activities();
    expect(rows.filter((r) => r.a).map((r) => r.a)).toEqual(["realiseren", "realiseren"]); // first item of each of the two batches (40 + 5)
    expect((await tagStatus(R)).error).toBeNull();
  });

  test("a failing batch sets the error, stops running and keeps earlier batches", async () => {
    db.update(schema.question).set({ activity: null }).where(inArray(schema.question.id, ids)).run();
    let calls = 0;
    startTagging(R, {}, {
      generate: async (items) => {
        if (++calls === 2) throw new Error("model down");
        return items.map((i) => ({ id: i.id, activity: "adviseren" as const }));
      },
    });
    const spy = spyOn(console, "error").mockImplementation(() => {});
    await tagJobDone(R);
    spy.mockRestore();
    expect(await tagStatus(R)).toEqual({ tagged: 40, total: 45, running: false, error: "model down" });
    // a new run clears the error and finishes the rest
    startTagging(R, {});
    await tagJobDone(R);
    expect(await tagStatus(R)).toEqual({ tagged: 45, total: 45, running: false, error: null });
  });
});

describe("admin tag routes", () => {
  test("non-admin is refused, unknown reader is 404", async () => {
    expect((await call("student", `/readers/${R}/tags`)).status).toBe(403);
    expect((await call("student", `/readers/${R}/tags`, {})).status).toBe(403);
    expect((await call("admin", "/readers/nope/tags")).status).toBe(404);
    expect((await call("admin", "/readers/nope/tags", {})).status).toBe(404);
  });

  test("invalid body is 400", async () => {
    expect((await call("admin", `/readers/${R}/tags`, { all: "yes" })).status).toBe(400);
  });

  test("GET returns the status shape", async () => {
    const r = await call("admin", `/readers/${R}/tags`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ tagged: 45, total: 45, running: false, error: null });
  });

  test("POST starts a job (202) and a second POST while running is 409", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    startTagging(R, { all: true }, { generate: async (items) => (await gate, items.map((i) => ({ id: i.id, activity: "ontwerpen" as const }))) });
    expect((await (await call("admin", `/readers/${R}/tags`)).json()).running).toBe(true);
    expect((await call("admin", `/readers/${R}/tags`, {})).status).toBe(409);
    release();
    await tagJobDone(R);
    const r = await call("admin", `/readers/${R}/tags`, { all: false });
    expect(r.status).toBe(202);
    await tagJobDone(R);
    expect((await tagStatus(R)).running).toBe(false);
  });
});
