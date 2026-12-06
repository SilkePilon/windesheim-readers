import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { websocket } from "@hono/bun";
import { and, eq, inArray } from "drizzle-orm";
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
const EMAILS = { student: "kmc-student@student.windesheim.nl", admin: "kmc-admin@windesheim.nl" };
const cookies = { student: "", admin: "" };

const day = 24 * 3600 * 1000;
const midnight = (n = 0) => startOfDay(new Date(startOfDay().getTime() + n * day + 12 * 3600e3)).getTime();
const RS = ["kmc-r1", "kmc-r2", "kmc-r3", "kmc-r4"]; // r2 unpublished, r3 not in the KM
const uid = (who: keyof typeof EMAILS) => db.select().from(schema.user).where(eq(schema.user.email, EMAILS[who])).get()!.id;
const KMID = "kmc-km";
const CARDS = ["kmc-c1", "kmc-c2", "kmc-c3", "kmc-c4", "kmc-c5", "kmc-c6"];

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  for (const who of ["student", "admin"] as const) cookies[who] = await login(EMAILS[who]);
  db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.email, EMAILS.admin)).run();
  db.insert(schema.reader).values(RS.map((id, i) => ({ id, title: `Reader ${i}`, fileName: "a.pdf", status: "ready" as const, published: i !== 1 }))).run();
  const les = (id: string, readerId: string, status: "ready" | "pending") => ({ id, readerId, code: id, title: id, week: 1, position: 0, startPage: 1, endPage: 2, status });
  db.insert(schema.lesson).values([les("kmc-l1", RS[0]!, "ready"), les("kmc-l1p", RS[0]!, "pending"), les("kmc-l2", RS[1]!, "ready"), les("kmc-l3", RS[2]!, "ready"), les("kmc-l4", RS[3]!, "ready")]).run();
  const card = (id: string, lessonId: string) => ({ id, lessonId, front: `front ${id}`, back: `back ${id}` });
  db.insert(schema.flashcard).values([
    card("kmc-c1", "kmc-l1"), card("kmc-c2", "kmc-l1"), card("kmc-c3", "kmc-l1"),
    card("kmc-c4", "kmc-l1p"), card("kmc-c5", "kmc-l2"), card("kmc-c6", "kmc-l3"),
    card("kmc-c7", "kmc-l4"),
  ]).run();
  db.insert(schema.kennismeting).values({ id: KMID, name: "KM C", date: midnight(2) }).run();
  db.insert(schema.kennismetingReader).values([
    { kmId: KMID, readerId: RS[0]!, questions: 5, position: 0, dpdSubject: "Infrastructuur" },
    { kmId: KMID, readerId: RS[1]!, questions: 5, position: 1, dpdSubject: "Software" },
    { kmId: KMID, readerId: RS[3]!, questions: 5, position: 2, dpdSubject: "Opdracht" },
  ]).run();
});

afterAll(() => {
  db.delete(schema.cardReview).where(eq(schema.cardReview.userId, uid("student"))).run();
  db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, KMID)).run();
  db.delete(schema.reader).where(inArray(schema.reader.id, RS)).run();
  server.stop(true);
  logSpy.mockRestore();
  resetEmailGate();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
});

const get = async (who: keyof typeof cookies, qs = "") => {
  const r = await fetch(`${base}/api/km/cards${qs}`, { headers: { cookie: cookies[who] } });
  return { status: r.status, json: (await r.json()) as any };
};
const review = (flashcardId: string, rating: number) =>
  fetch(`${base}/api/review`, { method: "POST", headers: { cookie: cookies.student, "content-type": "application/json" }, body: JSON.stringify({ flashcardId, rating }) });
const ids = (j: any) => j.cards.map((c: any) => c.id).sort();
const lastRating = (id: string) =>
  db.select().from(schema.cardReview).where(and(eq(schema.cardReview.userId, uid("student")), eq(schema.cardReview.flashcardId, id))).get()?.lastRating;

describe("POST /review lastRating", () => {
  test("is written on insert and updated on later reviews", async () => {
    expect((await review("kmc-c1", 1)).status).toBe(200);
    expect(lastRating("kmc-c1")).toBe(1);
    expect((await review("kmc-c1", 3)).status).toBe(200);
    expect(lastRating("kmc-c1")).toBe(3);
  });
});

describe("GET /km/cards", () => {
  test("requires login", async () => {
    expect((await fetch(`${base}/api/km/cards`)).status).toBe(401);
  });

  test("students only get cards of ready lessons of published KM readers", async () => {
    const r = await get("student");
    expect(r.status).toBe(200);
    expect(ids(r.json)).toEqual(["kmc-c1", "kmc-c2", "kmc-c3", "kmc-c7"]);
    const c = r.json.cards.find((x: any) => x.id === "kmc-c2");
    expect(c).toEqual({ id: "kmc-c2", readerId: RS[0], lessonCode: "kmc-l1", front: "front kmc-c2", back: "back kmc-c2", known: false });
    expect((await get("student", `?readerId=${RS[1]}`)).json.cards).toEqual([]);
    expect((await get("student", `?readerId=${RS[2]}`)).json.cards).toEqual([]);
  });

  test("admins see everything of the KM readers", async () => {
    expect(ids((await get("admin")).json)).toEqual(["kmc-c1", "kmc-c2", "kmc-c3", "kmc-c4", "kmc-c5", "kmc-c7"]);
  });

  test("readerId narrows to one reader", async () => {
    expect(ids((await get("student", `?readerId=${RS[3]}`)).json)).toEqual(["kmc-c7"]);
  });

  test("known follows the last rating: 1 is unknown, 3 and 2 are known, a legacy null is known", async () => {
    await review("kmc-c1", 3);
    await review("kmc-c2", 1);
    await review("kmc-c3", 2);
    db.update(schema.cardReview).set({ lastRating: null }).where(and(eq(schema.cardReview.userId, uid("student")), eq(schema.cardReview.flashcardId, "kmc-c3"))).run();
    const known = Object.fromEntries((await get("student")).json.cards.map((c: any) => [c.id, c.known]));
    expect(known).toEqual({ "kmc-c1": true, "kmc-c2": false, "kmc-c3": true, "kmc-c7": false });
    await review("kmc-c3", 2);
    expect(lastRating("kmc-c3")).toBe(2);
    expect((await get("student")).json.cards.find((c: any) => c.id === "kmc-c3").known).toBe(true);
  });

  test("filter=unknown keeps never-reviewed and rated-1 cards", async () => {
    expect(ids((await get("student", "?filter=unknown")).json)).toEqual(["kmc-c2", "kmc-c7"]);
    expect(ids((await get("student", `?filter=unknown&readerId=${RS[3]}`)).json)).toEqual(["kmc-c7"]);
  });

  test("no active KM gives 404 NO_KM", async () => {
    db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, KMID)).run(); // last test: afterAll cleans the rest
    const r = await get("student");
    expect([r.status, r.json.error]).toEqual([404, "NO_KM"]);
  });
});
