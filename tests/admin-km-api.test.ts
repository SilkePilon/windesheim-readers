import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { websocket } from "@hono/bun";
import { eq, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { resetEmailGate } from "../server/lib/email-gate";
import { defaultDpdSubject } from "../server/lib/km";
import { startOfDay } from "../server/lib/time";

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
const EMAILS = { student: "km-student@student.windesheim.nl", admin: "km-admin@windesheim.nl" };
const cookies = { student: "", admin: "" };
const call = (who: keyof typeof cookies, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  fetch(`${base}/api/admin/kennismetingen${path}`, {
    method,
    headers: { cookie: cookies[who], ...(body === undefined ? {} : { "content-type": "application/json", origin: "http://localhost:5173" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });


const RS = ["km-r1", "km-r2", "km-r3"];
const day = 24 * 3600 * 1000;
const todayStart = () => Math.floor(Date.now() / day) * day;
const kmBody = (over: Record<string, unknown> = {}) => ({
  name: "KM test 1",
  date: todayStart() + 3 * day,
  dpdNumber: 1,
  readers: [
    { readerId: RS[0], questions: 40, dpdSubject: "Een" },
    { readerId: RS[1], questions: 20, dpdSubject: "Twee" },
  ],
  ...over,
});
const created: string[] = [];
const list = async () => (await (await call("admin", "")).json()) as { kms: any[]; dpdImport: boolean };

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  for (const who of ["student", "admin"] as const) cookies[who] = await login(EMAILS[who]);
  db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.email, EMAILS.admin)).run();
  db.insert(schema.reader).values(RS.map((id, i) => ({ id, title: `Reader ${i}`, fileName: "a.pdf", status: "ready" as const, published: i !== 1 }))).run();
});

afterAll(() => {
  if (created.length) db.delete(schema.kennismeting).where(inArray(schema.kennismeting.id, created)).run();
  db.delete(schema.reader).where(inArray(schema.reader.id, RS)).run();
  db.delete(schema.setting).where(eq(schema.setting.key, "km")).run();
  server.stop(true);
  logSpy.mockRestore();
  resetEmailGate();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
});

describe("admin kennismetingen API", () => {
  test("student gets 403", async () => {
    expect((await call("student", "")).status).toBe(403);
    expect((await call("student", "", kmBody())).status).toBe(403);
  });

  test("admin creates a KM and it is listed active", async () => {
    const r = await call("admin", "", kmBody());
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    created.push(id);
    const km = (await list()).kms.find((k) => k.id === id);
    expect(km.active).toBe(true);
    expect(km.readers.map((x: any) => [x.readerId, x.title, x.questions, x.position, x.dpdSubject])).toEqual([
      [RS[0], "Reader 0", 40, 0, "Een"],
      [RS[1], "Reader 1", 20, 1, "Twee"],
    ]);
  });

  test("validation: two readers at 40, empty readers, duplicates, unknown reader", async () => {
    const two = [
      { readerId: RS[0], questions: 40, dpdSubject: "A" },
      { readerId: RS[1], questions: 40, dpdSubject: "B" },
    ];
    expect((await call("admin", "", kmBody({ readers: two }))).status).toBe(400);
    expect((await call("admin", "", kmBody({ readers: [] }))).status).toBe(400);
    const dup = [{ readerId: RS[0], questions: 40, dpdSubject: "A" }, { readerId: RS[0], questions: 20, dpdSubject: "B" }];
    expect((await call("admin", "", kmBody({ readers: dup }))).status).toBe(400);
    expect((await call("admin", "", kmBody({ readers: [{ readerId: "nope", questions: 20, dpdSubject: "A" }] }))).status).toBe(400);
  });

  test("PATCH reorders positions; unknown id is 404", async () => {
    const id = created[0]!;
    const swapped = kmBody({
      readers: [
        { readerId: RS[1], questions: 20, dpdSubject: "Twee" },
        { readerId: RS[0], questions: 40, dpdSubject: "Een" },
      ],
    });
    expect((await call("admin", `/${id}`, swapped, "PATCH")).status).toBe(200);
    const km = (await list()).kms.find((k) => k.id === id);
    expect(km.readers.map((x: any) => x.readerId)).toEqual([RS[1], RS[0]]);
    expect((await call("admin", "/nope", swapped, "PATCH")).status).toBe(404);
  });

  test("only the earliest upcoming KM is active", async () => {
    const r = await call("admin", "", kmBody({ name: "KM later", date: todayStart() + 30 * day }));
    const { id } = (await r.json()) as { id: string };
    created.push(id);
    const kms = (await list()).kms;
    expect(kms.find((k) => k.id === id).active).toBe(false);
    expect(kms.find((k) => k.id === created[0]).active).toBe(true);
  });

  test("DELETE removes the KM and its reader rows", async () => {
    const id = created[1]!;
    expect((await call("admin", `/${id}`, undefined, "DELETE")).status).toBe(200);
    expect((await list()).kms.some((k) => k.id === id)).toBe(false);
    expect(db.select().from(schema.kennismetingReader).where(eq(schema.kennismetingReader.kmId, id)).all()).toHaveLength(0);
    expect((await call("admin", `/${id}`, undefined, "DELETE")).status).toBe(404);
  });

  test("PUT /settings round-trips", async () => {
    expect((await list()).dpdImport).toBe(true); // on by default
    expect((await call("admin", "/settings", { dpdImport: false }, "PUT")).status).toBe(200);
    expect((await list()).dpdImport).toBe(false);
    expect((await call("admin", "/settings", { dpdImport: "x" }, "PUT")).status).toBe(400);
    await call("admin", "/settings", { dpdImport: true }, "PUT");
    expect((await list()).dpdImport).toBe(true);
  });

  test("a non-midnight date is stored as Amsterdam midnight (POST and PATCH)", async () => {
    const noon = startOfDay().getTime() + 40 * day + 12.5 * 3600e3;
    const r = await call("admin", "", kmBody({ name: "KM noon", date: noon }));
    const { id } = (await r.json()) as { id: string };
    created.push(id);
    const expected = startOfDay(new Date(noon)).getTime();
    expect((await list()).kms.find((k) => k.id === id).date).toBe(expected);
    expect((await call("admin", `/${id}`, kmBody({ name: "KM noon", date: noon + 3600e3 }), "PATCH")).status).toBe(200);
    expect((await list()).kms.find((k) => k.id === id).date).toBe(expected);
  });

  test("defaultDpdSubject", () => {
    expect(defaultDpdSubject("Organisatieprocessen BC1", "x")).toBe("Organisatieprocessen");
    expect(defaultDpdSubject("Infra BC12", "x")).toBe("Infra");
    expect(defaultDpdSubject(null, "Titel")).toBe("Titel");
  });
});
