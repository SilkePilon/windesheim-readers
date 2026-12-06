import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { websocket } from "@hono/bun";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { startOfDay } from "../server/lib/time";
import { resetEmailGate } from "../server/lib/email-gate";
import { limits } from "../server/limits";
import { DpdError } from "../server/lib/dpd";
import { dpdClient } from "../server/lib/dpd-import";
import { getKmSettings, setKmSettings } from "../server/lib/km";
import { DPD_CHANGED_MESSAGE, resetDpdChangedReports } from "../server/lib/feedback-store";
import type { Activity, DpdKm } from "../shared/km";

runMigrations();

let server: ReturnType<typeof Bun.serve>;
let base = "";
const saved = { header: env.clientIpHeader, disabled: env.rateLimitDisabled, client: { ...dpdClient } };
const savedSetting = db.select().from(schema.setting).where(eq(schema.setting.key, "km")).get();

// Everything written to the console, to prove no secret ever reaches it.
const out: string[] = [];
const record = (...args: unknown[]) => out.push(args.map((a) => (typeof a === "string" ? a : Bun.inspect(a))).join(" "));
const links = new Map<string, string>();
const spies = [
  spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    record(...args);
    const m = /\[magic-link\] (\S+)\n\s+(\S+)/.exec(String(args[0]));
    if (m) links.set(m[1]!, m[2]!);
  }),
  spyOn(console, "warn").mockImplementation(record),
  spyOn(console, "error").mockImplementation(record),
  spyOn(console, "info").mockImplementation(record),
  spyOn(console, "debug").mockImplementation(record),
];
// Imported after the spies, so the request logger writes into them too.
const { app } = await import("../server/app");

let n = 0;
async function login(email: string) {
  links.delete(email);
  const ip = `198.46.${Math.floor(++n / 250)}.${n % 250}`;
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
const EMAILS = {
  student: "dpdt-student@student.windesheim.nl",
  other: "dpdt-other@student.windesheim.nl",
  third: "dpdt-third@student.windesheim.nl",
};
type Who = keyof typeof EMAILS;
const cookies: Record<Who, string> = { student: "", other: "", third: "" };
/** The server's DPD bug reports. */
const ours = and(isNull(schema.feedback.userId), eq(schema.feedback.message, DPD_CHANGED_MESSAGE));
const uid = (who: Who) => db.select().from(schema.user).where(eq(schema.user.email, EMAILS[who])).get()!.id;

// Secrets planted in requests, fake DPD answers and errors. None may reach a log, response, error report or table.
const SECRET_EMAIL = "geheim.zz.dpdadres@windesheim.nl";
const SECRET_TOKEN = "eyJSECRETTOKENaaa.eyJSECRETTOKENbbb.SECRETTOKENccc";
const SECRET_LINK = `https://dpd.hbo-ict.org/auth/magic-login?token=${SECRET_TOKEN}`;
const SECRET_COOKIE = "ap-auth=SECRETCOOKIEVALUE";
const SECRET_CAUSE = "SECRETHUBCAUSE server said: stack trace";
const SECRETS = [SECRET_EMAIL, SECRET_TOKEN, "SECRETTOKEN", SECRET_COOKIE, "SECRETCOOKIEVALUE", "SECRETHUBCAUSE"];

const fail = (kind: "expired" | "unavailable" | "changed" | "empty") => {
  const e = new DpdError(kind, `${SECRET_COOKIE} ${SECRET_LINK}`);
  (e as { cause?: unknown }).cause = new Error(SECRET_CAUSE);
  return e;
};

const day = 24 * 3600 * 1000;
/** Amsterdam midnight `n` days from today (noon offset keeps DST days exact). */
const midnight = (k = 0) => startOfDay(new Date(startOfDay().getTime() + k * day + 12 * 3600e3)).getTime();
const RS = ["dpdt-r1", "dpdt-r2", "dpdt-r3"]; // r3 is unpublished
const mc4 = { type: "mc" as const, options: ["a", "b", "c", "d"], answer: 0, explanation: "e" };
const kmId = "dpdt-km";

const cells = (v: Partial<Record<Activity, [number, number]>>) => {
  const r = { analyseren: null, adviseren: null, ontwerpen: null, realiseren: null, manage_control: null } as DpdKm["totals"];
  for (const [a, x] of Object.entries(v)) r[a as Activity] = { correct: x![0], total: x![1] };
  return r;
};
/** KM1 and KM2 scored; KM3 is listed with 0-answer totals only, so it isn't "the latest". */
const KMS: DpdKm[] = [
  {
    km: 2, missed: false,
    totals: cells({ analyseren: [3, 6], realiseren: [4, 4] }),
    subjects: [
      { subject: "Software", cells: cells({ realiseren: [1, 4], analyseren: [5, 5] }) },
      { subject: "  gebruikersINTERACTIE ", cells: cells({ ontwerpen: [1, 3], adviseren: [1, 1] }) },
      { subject: "Hardware Interfacing", cells: cells({ analyseren: [0, 9] }) },
      { subject: "Infrastructuur", cells: cells({ analyseren: [0, 5] }) }, // unpublished reader for students
    ],
  },
  {
    km: 1, missed: false,
    totals: cells({ adviseren: [2, 2] }),
    subjects: [{ subject: "Software", cells: cells({ adviseren: [0, 8] }) }],
  },
  { km: 3, missed: false, totals: cells({ analyseren: [0, 0] }), subjects: [] },
];

let fetchCalls: string[] = [];
let requestCalls: string[] = [];
let nextFetch: () => Promise<DpdKm[]> = async () => KMS;
let nextRequest: () => Promise<void> = async () => {};

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  for (const who of Object.keys(EMAILS) as Who[]) cookies[who] = await login(EMAILS[who]);
  env.rateLimitDisabled = false;
  dpdClient.fetchDpdResults = async (link: string) => {
    fetchCalls.push(link);
    return nextFetch();
  };
  dpdClient.requestDpdLink = async (email: string) => {
    requestCalls.push(email);
    return nextRequest();
  };
  db.insert(schema.reader).values(RS.map((id, i) => ({ id, title: `Reader ${i}`, fileName: "a.pdf", status: "ready" as const, published: i !== 2 }))).run();
  db.insert(schema.lesson).values(RS.map((readerId, i) => ({ id: `dpdt-l${i}`, readerId, code: `L${i}`, title: "t", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" as const }))).run();
  const qs = [
    ...[0, 1, 2].map((i) => ({ id: `dpdt-so-rea${i}`, lessonId: "dpdt-l0", activity: "realiseren" as const })),
    { id: "dpdt-gi-ont0", lessonId: "dpdt-l1", activity: "ontwerpen" as const },
    { id: "dpdt-in-ana0", lessonId: "dpdt-l2", activity: "analyseren" as const },
  ];
  db.insert(schema.question).values(qs.map((x) => ({ ...x, type: "mc" as const, data: mc4, prompt: x.id }))).run();
  db.insert(schema.kennismeting).values({ id: kmId, name: "DPD test", date: midnight(3) }).run();
  db.insert(schema.kennismetingReader).values([
    { kmId, readerId: RS[0]!, questions: 40, position: 0, dpdSubject: "Software" },
    { kmId, readerId: RS[1]!, questions: 20, position: 1, dpdSubject: "Gebruikersinteractie" },
    { kmId, readerId: RS[2]!, questions: 20, position: 2, dpdSubject: "Infrastructuur" },
  ]).run();
});

afterAll(() => {
  Object.assign(dpdClient, saved.client);
  db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, kmId)).run();
  db.delete(schema.reader).where(inArray(schema.reader.id, RS)).run();
  db.delete(schema.feedback).where(ours).run();
  db.delete(schema.setting).where(eq(schema.setting.key, "km")).run();
  if (savedSetting) db.insert(schema.setting).values(savedSetting).run();
  server.stop(true);
  for (const s of spies) s.mockRestore();
  resetEmailGate();
  resetDpdChangedReports();
  for (const l of Object.values(limits)) l.reset();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
});

beforeEach(() => {
  for (const l of Object.values(limits)) l.reset();
  db.delete(schema.feedback).where(ours).run();
  resetDpdChangedReports();
  setKmSettings({ dpdImport: true });
  fetchCalls = [];
  requestCalls = [];
  nextFetch = async () => KMS;
  nextRequest = async () => {};
});

const call = (who: Who | null, method: string, path: string, body?: unknown) =>
  fetch(`${base}/api${path}`, {
    method,
    headers: { ...(who ? { cookie: cookies[who] } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const res = async (r: Promise<Response>) => {
  const x = await r;
  return { status: x.status, json: (await x.json()) as any };
};
const request = (who: Who, email: string) => res(call(who, "POST", "/km/dpd/request", { email }));
const doImport = (who: Who, link: string = SECRET_LINK) => res(call(who, "POST", "/km/dpd/import", { link }));
const view = async (who: Who) => (await res(call(who, "GET", "/km"))).json;
const rows = (who: Who) => db.select().from(schema.dpdResult).where(eq(schema.dpdResult.userId, uid(who))).all();
const dpdEmailOf = (who: Who) => db.select({ e: schema.user.dpdEmail }).from(schema.user).where(eq(schema.user.id, uid(who))).get()!.e;
const reports = () => db.select().from(schema.feedback).where(ours).all();
const OLD = { km: 9, missed: false, subject: "Oud", activity: "analyseren", correct: 1, total: 2, fetchedAt: new Date(1000) };
const seedOld = (who: Who) => {
  db.delete(schema.dpdResult).where(eq(schema.dpdResult.userId, uid(who))).run();
  db.insert(schema.dpdResult).values({ ...OLD, userId: uid(who) }).run();
};

describe("kill switch", () => {
  test("defaults to on", () => {
    db.delete(schema.setting).where(eq(schema.setting.key, "km")).run();
    expect(getKmSettings()).toEqual({ dpdImport: true });
  });

  test("off: both endpoints answer 503 DISABLED without calling DPD", async () => {
    setKmSettings({ dpdImport: false });
    expect(await request("student", SECRET_EMAIL)).toEqual({ status: 503, json: { error: "DISABLED" } });
    expect(await doImport("student")).toEqual({ status: 503, json: { error: "DISABLED" } });
    expect(requestCalls).toEqual([]);
    expect(fetchCalls).toEqual([]);
    expect((await view("student")).dpdImport).toBe(false);
  });

  test("off: earlier imports stay visible and can still be deleted", async () => {
    expect((await doImport("student")).status).toBe(200);
    setKmSettings({ dpdImport: false });
    const v = await view("student");
    expect(v.dpdImport).toBe(false);
    expect(v.dpd).not.toBeNull();
    expect(v.dpd.kms.map((k: DpdKm) => k.km)).toEqual([1, 2, 3]);
    expect(await res(call("student", "DELETE", "/km/dpd"))).toEqual({ status: 200, json: { ok: true } });
    expect((await view("student")).dpd).toBeNull();
    expect(rows("student")).toHaveLength(0);
  });
});

describe("POST /km/dpd/request", () => {
  test("requires login", async () => {
    expect((await call(null, "POST", "/km/dpd/request", { email: SECRET_EMAIL })).status).toBe(401);
  });

  test("only @windesheim.nl addresses", async () => {
    for (const email of ["a.b@student.windesheim.nl", "a.b@gmail.com", "windesheim.nl", "a@windesheim.nl.evil.com", "", 5]) {
      expect((await res(call("student", "POST", "/km/dpd/request", { email }))).status).toBe(400);
    }
    expect((await res(call("student", "POST", "/km/dpd/request", { email: SECRET_EMAIL, x: 1 }))).status).toBe(400);
    expect(requestCalls).toEqual([]);
  });

  test("normalises and saves the address, asks DPD, answers ok", async () => {
    expect(await request("student", `  ${SECRET_EMAIL.toUpperCase()} `)).toEqual({ status: 200, json: { ok: true } });
    expect(requestCalls).toEqual([SECRET_EMAIL]);
    expect(dpdEmailOf("student")).toBe(SECRET_EMAIL);
    expect((await view("student")).dpdEmail).toBe(SECRET_EMAIL);
    expect((await view("other")).dpdEmail).toBeNull();
  });

  test("DPD failures map to 502 unavailable, a changed page to 503 changed", async () => {
    nextRequest = async () => Promise.reject(fail("unavailable"));
    expect(await request("student", SECRET_EMAIL)).toEqual({ status: 502, json: { error: "unavailable" } });
    nextRequest = async () => Promise.reject(new Error(`boom ${SECRET_EMAIL}`));
    expect(await request("student", SECRET_EMAIL)).toEqual({ status: 502, json: { error: "unavailable" } });
    nextRequest = async () => Promise.reject(fail("changed"));
    expect(await request("student", SECRET_EMAIL)).toEqual({ status: 503, json: { error: "changed" } });
    expect(reports()).toHaveLength(1);
  });

  test("3 per hour per user: the 4th is refused before DPD", async () => {
    for (let i = 0; i < 3; i++) expect((await request("student", `user.limit${i}@windesheim.nl`)).status).toBe(200);
    const r = await request("student", "user.limit3@windesheim.nl");
    expect(r.status).toBe(429);
    expect(r.json.error).toBe("RATE_LIMITED");
    expect(requestCalls).toHaveLength(3);
    expect((await request("other", "user.limit3@windesheim.nl")).status).toBe(200);
  });

  test("3 per hour per target address, across users", async () => {
    expect((await request("student", "same.target@windesheim.nl")).status).toBe(200);
    expect((await request("other", "Same.Target@windesheim.nl")).status).toBe(200);
    expect((await request("third", "same.target@windesheim.nl")).status).toBe(200);
    expect((await request("student", " SAME.target@windesheim.nl")).status).toBe(429);
    expect(requestCalls).toHaveLength(3);
    expect((await request("student", "another.target@windesheim.nl")).status).toBe(200);
  });
});

describe("POST /km/dpd/import", () => {
  test("requires login; a bad link is 400 BAD_LINK, an oversized one 400", async () => {
    expect((await call(null, "POST", "/km/dpd/import", { link: SECRET_LINK })).status).toBe(401);
    for (const link of ["https://example.com/auth/magic-login?token=a.b.c", "hallo", "http://dpd.hbo-ict.org/auth/magic-login?token=x"]) {
      expect(await doImport("student", link)).toEqual({ status: 400, json: { error: "BAD_LINK" } });
    }
    expect((await doImport("student", "a".repeat(4001))).status).toBe(400);
    expect(fetchCalls).toEqual([]);
  });

  test("each DPD error kind maps to its status; nothing is stored", async () => {
    seedOld("student");
    const cases: [() => Promise<DpdKm[]>, number, string][] = [
      [async () => Promise.reject(fail("expired")), 410, "expired"],
      [async () => Promise.reject(fail("unavailable")), 502, "unavailable"],
      [async () => Promise.reject(new Error(`odd ${SECRET_LINK}`)), 502, "unavailable"],
      [async () => Promise.reject(fail("changed")), 503, "changed"],
    ];
    for (const [f, status, error] of cases) {
      nextFetch = f;
      expect(await doImport("student")).toEqual({ status, json: { error } });
    }
    expect(rows("student").map(({ userId, ...r }) => r)).toEqual([OLD]);
  });

  test("no Kennismeting rows yet is 409 empty: no admin report, earlier rows kept", async () => {
    seedOld("student");
    nextFetch = async () => Promise.reject(fail("empty"));
    expect(await doImport("student")).toEqual({ status: 409, json: { error: "empty" } });
    expect(reports()).toHaveLength(0);
    expect(rows("student").map(({ userId, ...r }) => r)).toEqual([OLD]);
  });

  test("a changed page files one admin bug report an hour, without personal data", async () => {
    nextFetch = async () => Promise.reject(fail("changed"));
    expect((await doImport("student")).status).toBe(503);
    expect((await doImport("other")).status).toBe(503);
    const r = reports();
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ type: "bug", userId: null, status: "new", screenshot: null });
    expect(r[0]!.message).toBe("DPD-import: de pagina van DPD is veranderd; ophalen werkt niet.");
    resetDpdChangedReports();
    expect((await doImport("student")).status).toBe(503);
    expect(reports()).toHaveLength(2);
    // The admin inbox can show it.
    const json = JSON.stringify(reports());
    for (const s of [...SECRETS, EMAILS.student, EMAILS.other, "Software"]) expect(json).not.toContain(s);
  });

  test("success replaces the user's rows in one go and returns the stored view", async () => {
    seedOld("student");
    seedOld("other");
    const safelinks = `https://eur03.safelinks.protection.outlook.com/?url=${encodeURIComponent(SECRET_LINK)}&data=x`;
    const r = await doImport("student", `  ${safelinks}\n`);
    expect(r.status).toBe(200);
    expect(fetchCalls).toEqual([SECRET_LINK]);
    expect(Math.abs(r.json.fetchedAt - Date.now())).toBeLessThan(10_000);

    const stored = rows("student");
    expect(stored.some((x) => x.km === 9)).toBe(false);
    // one row per non-null cell, totals included
    expect(stored).toHaveLength(2 + 2 + 2 + 1 + 1 + 1 + 1 + 1);
    expect(stored.find((x) => x.km === 3)).toMatchObject({ subject: "__total__", activity: "analyseren", correct: 0, total: 0 });
    expect(rows("other")).toHaveLength(1); // untouched

    const expected = [
      { km: 1, missed: false, totals: KMS[1]!.totals, subjects: [{ subject: "Software", cells: KMS[1]!.subjects[0]!.cells }] },
      {
        km: 2, missed: false,
        totals: KMS[0]!.totals,
        subjects: ["  gebruikersINTERACTIE ", "Hardware Interfacing", "Infrastructuur", "Software"].map((s) => ({
          subject: s,
          cells: KMS[0]!.subjects.find((x) => x.subject === s)!.cells,
        })),
      },
      { km: 3, missed: false, totals: KMS[2]!.totals, subjects: [] },
    ];
    expect(r.json.kms).toEqual(expected);
    const v = await view("student");
    expect(v.dpd).toEqual({ fetchedAt: r.json.fetchedAt, kms: expected });

    // A second import replaces everything.
    nextFetch = async () => [{ km: 4, missed: false, totals: cells({ ontwerpen: [1, 2] }), subjects: [] }];
    expect((await doImport("student")).status).toBe(200);
    expect(rows("student").map((x) => [x.km, x.subject, x.activity])).toEqual([[4, "__total__", "ontwerpen"]]);
  });

  test("weak spots come from the latest scored DPD KM, mapped to visible readers", async () => {
    expect((await doImport("student")).status).toBe(200);
    const v = await view("student");
    // KM2 (KM3 has no answers): Software Realiseren 1/4, Gebruikersinteractie Ontwerpen 1/3.
    // Adviseren 1/1 is below minTotal, Hardware Interfacing has no reader, Infrastructuur's reader is unpublished.
    expect(v.weak).toEqual({
      source: "dpd",
      cells: [
        { readerId: RS[0], activity: "realiseren", label: "SO · Realiseren", count: 3 },
        { readerId: RS[1], activity: "ontwerpen", label: "GI · Ontwerpen", count: 1 },
      ],
    });
    // Practice "weak" uses them too.
    const p = await res(call("student", "POST", "/km/practice", { kind: "weak" }));
    expect(p.json.questions.map((q: any) => q.id).sort()).toEqual(["dpdt-gi-ont0", "dpdt-so-rea0", "dpdt-so-rea1", "dpdt-so-rea2"]);
  });

  test("falls back to practice weak spots when no DPD subject matches", async () => {
    nextFetch = async () => [{ km: 1, missed: false, totals: cells({ analyseren: [0, 4] }), subjects: [{ subject: "Onbekend", cells: cells({ analyseren: [0, 4] }) }] }];
    expect((await doImport("student")).status).toBe(200);
    const v = await view("student");
    expect(v.dpd.kms).toHaveLength(1);
    expect(v.weak.source).toBe("practice");
  });

  test("a Kennismeting DPD greyed out (not taken) is stored as missed and never gives weak spots", async () => {
    nextFetch = async () => [
      { km: 1, missed: false, totals: cells({ realiseren: [1, 4] }), subjects: [{ subject: "Software", cells: cells({ realiseren: [1, 4] }) }] },
      { km: 2, missed: true, totals: cells({ ontwerpen: [0, 3] }), subjects: [{ subject: "Gebruikersinteractie", cells: cells({ ontwerpen: [0, 3] }) }] },
    ];
    expect((await doImport("student")).status).toBe(200);
    const v = await view("student");
    expect(v.dpd.kms.map((k: DpdKm) => [k.km, k.missed])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(rows("student").every((r) => r.missed === (r.km === 2))).toBe(true);
    // KM2 is newer but wasn't taken: weak spots come from KM1.
    expect(v.weak).toEqual({ source: "dpd", cells: [{ readerId: RS[0], activity: "realiseren", label: "SO · Realiseren", count: 3 }] });
  });

  test("skips weak DPD cells without KM questions; none left falls back to practice", async () => {
    // Software Adviseren 0/8 is the weakest, but Software has no Adviseren questions: not practisable.
    nextFetch = async () => [
      { km: 1, missed: false, totals: cells({ adviseren: [0, 8] }), subjects: [{ subject: "Software", cells: cells({ adviseren: [0, 8], realiseren: [1, 4] }) }] },
    ];
    expect((await doImport("student")).status).toBe(200);
    expect((await view("student")).weak).toEqual({
      source: "dpd",
      cells: [{ readerId: RS[0], activity: "realiseren", label: "SO · Realiseren", count: 3 }],
    });

    nextFetch = async () => [{ km: 1, missed: false, totals: cells({ adviseren: [0, 8] }), subjects: [{ subject: "Software", cells: cells({ adviseren: [0, 8] }) }] }];
    expect((await doImport("student")).status).toBe(200);
    expect((await view("student")).weak.source).toBe("practice");
  });

  test("10 per hour per user", async () => {
    for (let i = 0; i < 10; i++) expect((await doImport("student")).status).toBe(200);
    expect((await doImport("student")).status).toBe(429);
    expect(fetchCalls).toHaveLength(10);
    expect((await doImport("other")).status).toBe(200);
  });
});

describe("DELETE /km/dpd", () => {
  test("removes the user's rows and DPD address only", async () => {
    expect((await doImport("student")).status).toBe(200);
    expect((await doImport("other")).status).toBe(200);
    db.update(schema.user).set({ dpdEmail: SECRET_EMAIL }).where(eq(schema.user.id, uid("student"))).run();
    expect(await res(call("student", "DELETE", "/km/dpd"))).toEqual({ status: 200, json: { ok: true } });
    expect(rows("student")).toHaveLength(0);
    expect(dpdEmailOf("student")).toBeNull();
    const v = await view("student");
    expect(v).toMatchObject({ dpd: null, dpdEmail: null });
    expect(v.weak.source).toBe("practice");
    expect(rows("other").length).toBeGreaterThan(0);
    expect((await call(null, "DELETE", "/km/dpd")).status).toBe(401);
  });
});

describe("storage", () => {
  test("a duplicate subject keeps its first cells; a subject named like the totals row is skipped", async () => {
    nextFetch = async () => [
      {
        km: 5, missed: false,
        totals: cells({ analyseren: [1, 2] }),
        subjects: [
          { subject: "Software", cells: cells({ analyseren: [3, 4] }) },
          { subject: "Software", cells: cells({ analyseren: [0, 9], ontwerpen: [2, 2] }) },
          { subject: "__total__", cells: cells({ analyseren: [7, 7], adviseren: [7, 7] }) },
        ],
      },
    ];
    const r = await doImport("student");
    expect(r.status).toBe(200);
    expect(r.json.kms).toEqual([
      {
        km: 5, missed: false,
        totals: cells({ analyseren: [1, 2] }),
        subjects: [{ subject: "Software", cells: cells({ analyseren: [3, 4], ontwerpen: [2, 2] }) }],
      },
    ]);
    expect(rows("student")).toHaveLength(3);
  });
});

/** Makes SQLite refuse a write with a real (drizzle-wrapped) query error, for the length of `fn`. */
async function refusing(on: string, fn: () => Promise<void>) {
  db.run(sql.raw(`CREATE TEMP TRIGGER dpdt_refuse ${on} BEGIN SELECT RAISE(ABORT, 'refused by test'); END`));
  try {
    await fn();
  } finally {
    db.run(sql`DROP TRIGGER IF EXISTS temp.dpdt_refuse`);
  }
}

describe("DB failures", () => {
  const SECRET_SUBJECT = "SECRETSUBJECTNAME";
  const SECRET_SCORE = 98765;
  const leaky = (text: string) => [SECRET_EMAIL, SECRET_SUBJECT, String(SECRET_SCORE), "SECRETTOKEN"].filter((x) => text.includes(x));

  test("a failing write answers a bare 500 and logs neither the address nor the scores", async () => {
    const from = out.length;
    nextFetch = async () => [{ km: 1, missed: false, totals: cells({ analyseren: [SECRET_SCORE, SECRET_SCORE] }), subjects: [{ subject: SECRET_SUBJECT, cells: cells({ analyseren: [1, 2] }) }] }];
    const bodies: string[] = [];
    await refusing(`BEFORE UPDATE OF dpd_email ON main."user"`, async () => {
      const r = await request("student", SECRET_EMAIL);
      expect(r).toEqual({ status: 500, json: { error: "INTERNAL" } });
      bodies.push(JSON.stringify(r.json));
    });
    expect(requestCalls).toEqual([]); // nothing sent when the address couldn't be saved
    seedOld("student");
    await refusing("BEFORE INSERT ON main.dpd_result", async () => {
      const r = await doImport("student");
      expect(r).toEqual({ status: 500, json: { error: "INTERNAL" } });
      bodies.push(JSON.stringify(r.json));
    });
    expect(rows("student").map(({ userId, ...r }) => r)).toEqual([OLD]); // rolled back
    await refusing("BEFORE DELETE ON main.dpd_result", async () => {
      const r = await res(call("student", "DELETE", "/km/dpd"));
      expect(r).toEqual({ status: 500, json: { error: "INTERNAL" } });
      bodies.push(JSON.stringify(r.json));
    });
    const logged = out.slice(from).join("\n");
    expect(logged).toContain("[dpd] store failed");
    expect(leaky(logged)).toEqual([]);
    expect(leaky(bodies.join())).toEqual([]);
  });

  test("a report that couldn't be saved doesn't silence the next one", async () => {
    nextFetch = async () => Promise.reject(fail("changed"));
    await refusing("BEFORE INSERT ON main.feedback", async () => {
      expect((await doImport("student")).status).toBe(503);
    });
    expect(reports()).toHaveLength(0);
    expect((await doImport("student")).status).toBe(503);
    expect(reports()).toHaveLength(1);
  });
});

describe("privacy", () => {
  test("no admin route reads dpd_result", () => {
    const dir = join(import.meta.dir, "../server/routes");
    const files = readdirSync(dir).filter((f) => f.startsWith("admin") && f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src).not.toMatch(/dpdResult|dpd_result|dpd-import/);
    }
  });

  test("no secret reached the console, an error report or the results table", async () => {
    // Its own traffic, so it also holds when run alone: every failure path, a success and a delete.
    nextRequest = async () => Promise.reject(fail("changed"));
    expect((await request("student", SECRET_EMAIL)).status).toBe(503);
    nextRequest = async () => Promise.reject(new Error(`boom ${SECRET_EMAIL} ${SECRET_COOKIE}`));
    expect((await request("student", SECRET_EMAIL)).status).toBe(502);
    for (const kind of ["expired", "unavailable", "changed"] as const) {
      nextFetch = async () => Promise.reject(fail(kind));
      expect((await doImport("student")).status).not.toBe(200);
    }
    nextFetch = async () => Promise.reject(new Error(`odd ${SECRET_LINK} ${SECRET_CAUSE}`));
    expect((await doImport("student")).status).toBe(502);
    nextFetch = async () => KMS;
    expect((await doImport("student", `${SECRET_LINK}\n`)).status).toBe(200);
    expect((await call("student", "DELETE", "/km/dpd")).status).toBe(200);
    expect((await doImport("student")).status).toBe(200);

    const logged = out.join("\n");
    expect(logged).toContain("[dpd]"); // the spy did see the failure lines
    for (const s of SECRETS) expect(logged).not.toContain(s);
    const stored = JSON.stringify([db.select().from(schema.feedback).all(), db.select().from(schema.dpdResult).all()]);
    for (const s of SECRETS) expect(stored).not.toContain(s);
  });
});
