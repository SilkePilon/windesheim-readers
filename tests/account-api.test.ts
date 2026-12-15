import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { websocket } from "@hono/bun";
import { eq } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { feedbackDir, saveScreenshot } from "../server/lib/feedback-store";
import { INACTIVE_MS, inactiveAccounts, sweepPersonalData } from "../server/lib/account";
import { forgetSeen } from "../server/middleware";
import { dayKey } from "../server/lib/time";

runMigrations();

const links = new Map<string, string>();
const spies = [
  spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    const m = /\[magic-link\] (\S+)\n\s+(\S+)/.exec(String(args[0]));
    if (m) links.set(m[1]!, m[2]!);
  }),
  spyOn(console, "error").mockImplementation(() => {}),
];
const { app } = await import("../server/app");

let server: ReturnType<typeof Bun.serve>;
let base = "";
const saved = { header: env.clientIpHeader, disabled: env.rateLimitDisabled };
let n = 0;
async function login(email: string) {
  const ip = `198.47.${Math.floor(++n / 250)}.${n % 250}`;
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
const get = (path: string, cookie: string) => fetch(`${base}${path}`, { headers: { cookie, origin: "http://localhost:5173" } });
const del = (cookie: string, body: unknown) =>
  fetch(`${base}/api/me`, {
    method: "DELETE",
    headers: { cookie, origin: "http://localhost:5173", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const userBy = (email: string) => db.select().from(schema.user).where(eq(schema.user.email, email)).get();

const A = "acct-a@student.windesheim.nl";
const B = "acct-b@student.windesheim.nl";
const cookies = { a: "", b: "" };

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  cookies.a = await login(A);
  cookies.b = await login(B);
  db.insert(schema.reader).values({ id: "acct-r", title: "R", fileName: "a.pdf", status: "ready", published: true }).run();
  db.insert(schema.lesson).values({ id: "acct-l", readerId: "acct-r", code: "1.1", title: "Les", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
  for (const [email, score] of [[A, 8], [B, 4]] as const) {
    const id = userBy(email)!.id;
    db.insert(schema.attempt).values({ id: `acct-att-${id}`, userId: id, lessonId: "acct-l", kind: "quiz", score, maxScore: 10 }).run();
  }
});

afterAll(() => {
  server.stop(true);
  env.clientIpHeader = saved.header;
  env.rateLimitDisabled = saved.disabled;
  for (const s of spies) s.mockRestore();
});

describe("GET /api/me/export", () => {
  test("a download with this account's data only, without secrets", async () => {
    const r = await get("/api/me/export", cookies.a);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toContain("attachment");
    const text = await r.text();
    const data = JSON.parse(text);
    expect(data.account.email).toBe(A);
    expect(data.attempts).toHaveLength(1);
    expect(data.attempts[0].score).toBe(8);
    expect(data.lessons).toEqual([{ id: "acct-l", code: "1.1", title: "Les" }]);
    expect(data.sessions.length).toBeGreaterThan(0);
    expect(text).not.toContain(B);
    // Session tokens never leave the server.
    const token = db.select().from(schema.session).where(eq(schema.session.userId, userBy(A)!.id)).get()!.token;
    expect(text).not.toContain(token);
  });

  test("needs a session", async () => {
    expect((await get("/api/me/export", "")).status).toBe(401);
  });
});

describe("last seen", () => {
  test("a request with a session records the visit", async () => {
    db.update(schema.user).set({ lastSeenAt: null }).where(eq(schema.user.email, A)).run();
    forgetSeen();
    await get("/api/me", cookies.a);
    const seen = userBy(A)!.lastSeenAt!.getTime();
    expect(Date.now() - seen).toBeLessThan(60_000);
  });
});

describe("DELETE /api/me", () => {
  test("refuses without the typed confirmation", async () => {
    expect((await del(cookies.a, {})).status).toBe(400);
    expect((await del(cookies.a, { confirm: "delete" })).status).toBe(400);
    expect(userBy(A)).toBeTruthy();
  });

  test("deletes the account with its data and signs out; others are untouched", async () => {
    const id = userBy(A)!.id;
    db.insert(schema.discordLink).values({ discordUserId: "acct-d1", userId: id, discordName: "a#1" }).run();
    db.insert(schema.discordEvent).values({ discordUserId: "acct-d1", kind: "quiz" }).run();
    db.insert(schema.discordDailyAnswer).values({ guildId: "g", day: dayKey(), discordUserId: "acct-d1", correct: true }).run();
    const shot = await saveScreenshot("acctshot1", new Uint8Array([1, 2, 3]), "png");
    db.insert(schema.feedback)
      .values({ id: "acct-fb", userId: id, type: "idea", message: "hallo daar", context: { path: "/" } as never, screenshot: shot })
      .run();

    const r = await del(cookies.a, { confirm: "DELETE" });
    expect(r.status).toBe(200);
    expect(r.headers.getSetCookie().some((c) => /session_token=;/.test(c) || /Max-Age=0/i.test(c))).toBe(true);

    expect(userBy(A)).toBeUndefined();
    expect(db.select().from(schema.attempt).where(eq(schema.attempt.userId, id)).all()).toHaveLength(0);
    expect(db.select().from(schema.session).where(eq(schema.session.userId, id)).all()).toHaveLength(0);
    expect(db.select().from(schema.feedback).where(eq(schema.feedback.id, "acct-fb")).all()).toHaveLength(0);
    expect(existsSync(join(feedbackDir(), shot))).toBe(false);
    expect(db.select().from(schema.discordLink).where(eq(schema.discordLink.discordUserId, "acct-d1")).all()).toHaveLength(0);
    expect(db.select().from(schema.discordEvent).where(eq(schema.discordEvent.discordUserId, "acct-d1")).all()).toHaveLength(0);
    expect(db.select().from(schema.discordDailyAnswer).where(eq(schema.discordDailyAnswer.discordUserId, "acct-d1")).all()).toHaveLength(0);
    expect(db.select().from(schema.emailSendLog).where(eq(schema.emailSendLog.email, A)).all()).toHaveLength(0);
    // The old cookie no longer works.
    expect((await get("/api/me", cookies.a)).status).toBe(401);

    const b = userBy(B)!;
    expect(db.select().from(schema.attempt).where(eq(schema.attempt.userId, b.id)).all()).toHaveLength(1);
    expect((await get("/api/me", cookies.b)).status).toBe(200);
  });
});

describe("privacy sweep", () => {
  const now = Date.now();
  const old = new Date(now - INACTIVE_MS - 86_400_000);

  test("deletes accounts inactive for a year, keeps recent visits and recent XP", () => {
    const mk = (id: string, lastSeenAt: Date | null, lastActiveDay?: string) => {
      db.insert(schema.user).values({ id, name: id, email: `${id}@student.windesheim.nl`, createdAt: old, lastSeenAt }).run();
      if (lastActiveDay) db.insert(schema.userStats).values({ userId: id, lastActiveDay }).run();
    };
    mk("acct-old", old);
    mk("acct-never", null); // never seen since this column: falls back to createdAt
    mk("acct-recent", new Date(now - 86_400_000));
    mk("acct-discord", old, dayKey(new Date(now - 3 * 86_400_000))); // XP on Discord only
    const ids = inactiveAccounts(now);
    expect(ids).toContain("acct-old");
    expect(ids).toContain("acct-never");
    expect(ids).not.toContain("acct-recent");
    expect(ids).not.toContain("acct-discord");
    expect(ids).not.toContain(userBy(B)!.id);
  });

  test("the sweep deletes them, plus expired sessions", async () => {
    const b = userBy(B)!;
    db.insert(schema.session)
      .values({ id: "acct-expired", token: "acct-expired-token", userId: b.id, expiresAt: new Date(now - 1000), createdAt: old, updatedAt: old })
      .run();
    const r = await sweepPersonalData(now);
    expect(r.accounts).toBe(2);
    expect(db.select().from(schema.user).where(eq(schema.user.id, "acct-old")).all()).toHaveLength(0);
    expect(db.select().from(schema.user).where(eq(schema.user.id, "acct-recent")).all()).toHaveLength(1);
    expect(db.select().from(schema.session).where(eq(schema.session.id, "acct-expired")).all()).toHaveLength(0);
    expect((await get("/api/me", cookies.b)).status).toBe(200);
  });
});

describe("admin users: last active", () => {
  test("a visit or XP day, whichever is later; null when neither", async () => {
    const b = userBy(B)!;
    db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, b.id)).run();
    db.insert(schema.user).values({ id: "acct-quiet", name: "q", email: "acct-quiet@student.windesheim.nl" }).run();
    db.insert(schema.user).values({ id: "acct-xp", name: "x", email: "acct-xp@student.windesheim.nl", lastSeenAt: new Date(Date.UTC(2026, 0, 1)) }).run();
    db.insert(schema.userStats).values({ userId: "acct-xp", lastActiveDay: "2026-03-02" }).run();
    const r = await get("/api/admin/users", cookies.b);
    expect(r.status).toBe(200);
    const rows = (await r.json()) as { id: string; lastActiveAt: number | null; lastSeenAt?: unknown }[];
    const by = (id: string) => rows.find((x) => x.id === id)!;
    expect(by("acct-quiet").lastActiveAt).toBeNull();
    expect(new Date(by("acct-xp").lastActiveAt!).toISOString().slice(0, 10)).toBe("2026-03-01"); // Amsterdam midnight = 23:00 UTC
    expect(Date.now() - by(b.id).lastActiveAt!).toBeLessThan(60 * 60_000);
    expect("lastSeenAt" in by(b.id)).toBe(false);
  });
});
