// Linked Roles and one-click linking (server/discord/roles): the metadata, the signed OAuth state,
// the callback's linking rules, pushing (skip, refresh, revoke), keeping roles fresh and
// unlinking. Discord's API is a fake `fetch`, replaced per test and restored after it.
import { afterAll, afterEach, beforeAll, describe, expect, jest, setSystemTime, spyOn, test } from "bun:test";
import { websocket } from "@hono/bun";
import { eq } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { env } from "../server/env";
import { resetEmailGate } from "../server/lib/email-gate";
import { decrypt, encrypt } from "../server/lib/crypto";
import { dayKey } from "../server/lib/time";

runMigrations();
const { app } = await import("../server/app");
const identity = await import("../server/discord/identity");
const roles = await import("../server/discord/roles");
const config = await import("../server/discord/config");
const { signActivityToken } = await import("../server/discord/activity");
const { awardXpOnly, onXpChanged } = await import("../server/lib/game");

const APP = "223456789012345678";
const SECRET = "roles-client-secret";
const BOT = "roles.bot.token";
const SITE = env.appUrl.replace(/\/$/, "");
const REDIRECT = `${SITE}/api/discord/oauth/callback`;
const VERIFY = `${SITE}/discord/roles`;
const PUSH = `/api/v10/users/@me/applications/${APP}/role-connection`;
const TOKEN = "/api/v10/oauth2/token";
const REVOKE = "/api/v10/oauth2/token/revoke";
const DAY = 86_400_000;

// ---------- a fake Discord ----------

const realFetch = globalThis.fetch;
interface Call {
  method: string;
  path: string;
  auth: string | null;
  body: string;
}
type Handler = (call: Call) => Response | Promise<Response>;
let calls: Call[] = [];

/** Discord's API by "METHOD /path"; other hosts (the test server) get the real fetch. */
function fakeDiscord(routes: Record<string, Handler>) {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.hostname !== "discord.com") return realFetch(input, init);
    const call = { method: req.method, path: url.pathname, auth: req.headers.get("authorization"), body: await req.text() };
    calls.push(call);
    const handler = routes[`${call.method} ${call.path}`];
    return handler ? handler(call) : Response.json({ message: "404: Not Found", code: 0 }, { status: 404 });
  }) as unknown as typeof fetch;
}
const form = (c: Call | undefined) => Object.fromEntries(new URLSearchParams(c?.body ?? ""));
const tokenSet = (tag: string) =>
  Response.json({ access_token: `at-${tag}`, token_type: "Bearer", expires_in: 604800, refresh_token: `rt-${tag}`, scope: "identify role_connections.write" });
const discordUser = (id: string, username: string, global_name: string | null = null) =>
  Response.json({ id, username, discriminator: "0", global_name, avatar: null, locale: "nl", mfa_enabled: false, flags: 0, public_flags: 0, premium_type: 0 });
const echo: Handler = (c) => Response.json(JSON.parse(c.body));
const pushes = () => calls.filter((c) => c.method === "PUT" && c.path === PUSH);

/** Waits for background work (an unlink drops roles without blocking the answer). */
async function until(cond: () => boolean, ms = 2000) {
  const end = performance.now() + ms;
  while (!cond()) {
    if (performance.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

// ---------- data ----------

const user = (id: string, extra: Partial<typeof schema.user.$inferInsert> = {}) =>
  db.insert(schema.user).values({ id, name: id, email: `${id}@student.windesheim.nl`, ...extra }).onConflictDoNothing().run();
const stats = (userId: string, s: { xp: number; streak: number; lastActiveDay: string | null }) =>
  db.insert(schema.userStats).values({ userId, ...s }).onConflictDoUpdate({ target: schema.userStats.userId, set: s }).run();
const oauthRow = (discordUserId: string) => db.select().from(schema.discordOauth).where(eq(schema.discordOauth.discordUserId, discordUserId)).get() ?? null;
/** A role connection as the callback leaves it: tokens `at-<tag>` / `rt-<tag>`, encrypted. */
const seedRow = (discordUserId: string, userId: string, tag: string, o: { expiresAt?: number; lastPushed?: unknown } = {}) =>
  db
    .insert(schema.discordOauth)
    .values({
      discordUserId,
      userId,
      accessToken: encrypt(`at-${tag}`),
      refreshToken: encrypt(`rt-${tag}`),
      expiresAt: new Date(o.expiresAt ?? Date.now() + 7 * DAY),
      scope: "identify role_connections.write",
      lastPushed: (o.lastPushed ?? null) as never,
    })
    .run();

// ---------- sessions ----------

let server: ReturnType<typeof Bun.serve>;
let base = "";
const saved = { header: env.clientIpHeader, disabled: env.rateLimitDisabled };
const savedSetting = db.select().from(schema.setting).where(eq(schema.setting.key, "discord")).get();
const links = new Map<string, string>();
const logSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
  const m = /\[magic-link\] (\S+)\n\s+(\S+)/.exec(String(args[0]));
  if (m) links.set(m[1]!, m[2]!);
});
let n = 0;
async function login(email: string) {
  links.delete(email);
  const ip = `198.62.${Math.floor(++n / 250)}.${n % 250}`;
  const r = await realFetch(`${base}/api/auth/sign-in/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173", "x-test-ip": ip },
    body: JSON.stringify({ email, callbackURL: "/" }),
  });
  expect(r.status).toBe(200);
  const url = new URL(links.get(email)!);
  const v = await realFetch(`${base}${url.pathname}${url.search}`, { redirect: "manual", headers: { "x-test-ip": ip } });
  return v.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const cookies = { anna: "", cas: "", dirk: "", finn: "", admin: "" };
const ids = { anna: "", cas: "", dirk: "", finn: "", admin: "" };
const emailOf = (who: keyof typeof cookies) => (who === "admin" ? "dr-admin@windesheim.nl" : `dr-${who}@student.windesheim.nl`);

const req = (path: string, cookie = "", method = "GET") => app.request(path, { method, headers: { cookie, "x-test-ip": "198.62.200.1" } });

/** GET /start as a student: where it sends the browser and the state cookie it set. */
async function start(cookie: string, intent: "roles" | "link" = "roles") {
  const r = await req(`/api/discord/oauth/start?intent=${intent}`, cookie);
  expect(r.status).toBe(302);
  const to = new URL(r.headers.get("location")!);
  const set = r.headers.getSetCookie().find((c) => c.startsWith("wr_doauth="))!;
  return { to, state: to.searchParams.get("state")!, cookie: set.split(";")[0]!, setCookie: set };
}
async function callback(query: string, cookie: string) {
  const r = await req(`/api/discord/oauth/callback?${query}`, cookie);
  return { status: r.status, location: r.headers.get("location"), setCookie: r.headers.getSetCookie() };
}
const connected = (status: string) => `/discord/connected?status=${status}`;

/** Discord says the redirect URL is registered (what the owner does once in the portal). */
async function redirectRegistered(uris = [REDIRECT]) {
  fakeDiscord({ "GET /api/v10/applications/@me": () => Response.json({ id: APP, name: "Windesheim Readers", redirect_uris: uris, role_connections_verification_url: VERIFY }) });
  await roles.refreshAppInfo();
  globalThis.fetch = realFetch;
}

beforeAll(async () => {
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  base = `http://127.0.0.1:${server.port}`;
  env.clientIpHeader = "x-test-ip";
  env.rateLimitDisabled = true;
  for (const who of Object.keys(cookies) as (keyof typeof cookies)[]) {
    cookies[who] = await login(emailOf(who));
    ids[who] = db.select().from(schema.user).where(eq(schema.user.email, emailOf(who))).get()!.id;
  }
  db.update(schema.user).set({ nickname: "Anna" }).where(eq(schema.user.id, ids.anna)).run();
  db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, ids.admin)).run();
  config.updateDiscordConfig({ clientId: APP, token: BOT, clientSecret: SECRET });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  db.delete(schema.discordOauth).run();
});

afterAll(() => {
  server.stop(true);
  logSpy.mockRestore();
  resetEmailGate();
  Object.assign(env, { clientIpHeader: saved.header, rateLimitDisabled: saved.disabled });
  if (savedSetting) db.update(schema.setting).set({ value: savedSetting.value }).where(eq(schema.setting.key, "discord")).run();
  else db.delete(schema.setting).where(eq(schema.setting.key, "discord")).run();
});

// ---------- tests ----------

describe("metadata", () => {
  // 00:30 on 12 December in Amsterdam (still the 11th in UTC).
  const now = new Date("2026-12-11T23:30:00Z");

  test("metadataFor: effective streak drops to 0 after a missed day", () => {
    user("dr-m1");
    db.insert(schema.userBadge).values([{ userId: "dr-m1", badge: "first_quiz" }, { userId: "dr-m1", badge: "streak_3" }]).run();
    stats("dr-m1", { xp: 250, streak: 5, lastActiveDay: "2026-12-10" });
    expect(roles.metadataFor("dr-m1", now)).toEqual({ level: 3, xp: 250, streak: 0, badges: 2, student: 1 });
    stats("dr-m1", { xp: 250, streak: 5, lastActiveDay: "2026-12-11" });
    expect(roles.metadataFor("dr-m1", now).streak).toBe(5);
    stats("dr-m1", { xp: 250, streak: 5, lastActiveDay: "2026-12-12" });
    expect(roles.metadataFor("dr-m1", now).streak).toBe(5);
  });

  test("metadataFor: student only for Windesheim email domains", () => {
    user("dr-m2", { email: "dr-m2@gmail.com" });
    user("dr-m3", { email: "dr-m3@windesheim.nl" });
    user("dr-m4", { email: "dr-m4@windesheim.nl.example.com" });
    expect(roles.metadataFor("dr-m2", now)).toEqual({ level: 1, xp: 0, streak: 0, badges: 0, student: 0 });
    expect(roles.metadataFor("dr-m3", now).student).toBe(1);
    expect(roles.metadataFor("dr-m4", now).student).toBe(0);
  });
});

describe("oauth state", () => {
  const p = { state: "s-123", userId: "u-1", intent: "roles" as const, exp: 2_000_000_000_000 };
  const now = 1_999_999_000_000;

  test("state: a tampered, expired or foreign state is refused", () => {
    const signed = roles.signState(p);
    expect(roles.verifyState(signed, now)).toEqual(p);

    const [body, sig] = signed.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...p, userId: "u-2" })).toString("base64url");
    expect(roles.verifyState(`${forged}.${sig}`, now)).toBeNull();
    expect(roles.verifyState(`${body}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`, now)).toBeNull();

    expect(roles.verifyState(signed, p.exp + 1)).toBeNull();

    // Same shape, other key: an Activity token is not a state.
    expect(roles.verifyState(signActivityToken({ d: "1", name: "x" }), now)).toBeNull();
    expect(roles.verifyState(roles.signState({ ...p, intent: "admin" as never }), now)).toBeNull();
    expect(roles.verifyState("", now)).toBeNull();
    expect(roles.verifyState("a.b.c", now)).toBeNull();
  });
});

describe("app setup at bot start", () => {
  test("registers the metadata once and points the verification URL at the site", async () => {
    config.setSync("roles-meta", undefined);
    let application = { id: APP, name: "Windesheim Readers", redirect_uris: [] as string[], role_connections_verification_url: null as string | null };
    const discord = {
      "GET /api/v10/applications/@me": () => Response.json(application),
      "PATCH /api/v10/applications/@me": (c: Call) => {
        application = { ...application, ...JSON.parse(c.body) };
        return Response.json(application);
      },
      [`PUT /api/v10/applications/${APP}/role-connections/metadata`]: echo,
    };
    fakeDiscord(discord);
    await roles.syncRoles(APP);

    const meta = calls.find((c) => c.method === "PUT")!;
    expect(meta.auth).toBe(`Bot ${BOT}`);
    const records = JSON.parse(meta.body) as { key: string; type: number; name: string; name_localizations?: { nl?: string }; description: string; description_localizations?: { nl?: string } }[];
    expect(records.map((r) => [r.key, r.type, r.name, r.name_localizations?.nl ?? r.name])).toEqual([
      ["level", 2, "Level", "Level"],
      ["xp", 2, "XP", "XP"],
      ["streak", 2, "Day streak", "Dagen op rij"],
      ["badges", 2, "Badges", "Badges"],
      ["student", 7, "Windesheim account linked", "Windesheim-account gekoppeld"],
    ]);
    for (const r of records) {
      expect(r.description.length).toBeGreaterThan(0);
      expect(r.description.length).toBeLessThanOrEqual(200);
      expect(r.description_localizations?.nl?.length).toBeGreaterThan(0);
    }
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.auth).toBe(`Bot ${BOT}`);
    expect(JSON.parse(patch.body)).toEqual({ role_connections_verification_url: VERIFY });
    expect(roles.rolesStatus()).toEqual({ metadata: true, verificationUrl: VERIFY, expectedVerificationUrl: VERIFY, redirectUri: REDIRECT, redirectRegistered: false, connected: 0 });
    // The redirect URL isn't in the portal yet: no one-click linking.
    expect(roles.oauthReady()).toBe(false);
    expect((await req("/api/discord/oauth/start?intent=roles", cookies.cas)).status).toBe(404);

    // The next start: nothing changed, so nothing is sent again. The owner added the redirect meanwhile.
    application.redirect_uris = [REDIRECT];
    fakeDiscord(discord);
    await roles.syncRoles(APP);
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    expect(roles.rolesStatus().redirectRegistered).toBe(true);
    expect(roles.oauthReady()).toBe(true);
  });

  test("the admin page reads the redirects again and shows the Linked Roles status", async () => {
    await redirectRegistered([]);
    expect(roles.oauthReady()).toBe(false);
    fakeDiscord({ "GET /api/v10/applications/@me": () => Response.json({ id: APP, redirect_uris: [REDIRECT], role_connections_verification_url: VERIFY }) });
    const r = await req("/api/admin/discord", cookies.admin);
    expect(r.status).toBe(200);
    const v = (await r.json()) as { roles: Record<string, unknown>; oauthReady: boolean };
    expect(v.roles).toMatchObject({ redirectUri: REDIRECT, redirectRegistered: true, verificationUrl: VERIFY, expectedVerificationUrl: VERIFY });
    expect(v.oauthReady).toBe(true);
  });

  test("start: logged in only; sends the browser to Discord with a 10-minute state cookie", async () => {
    await redirectRegistered();
    expect((await req("/api/discord/oauth/start?intent=roles")).status).toBe(401);
    const s = await start(cookies.cas, "link");
    expect(`${s.to.origin}${s.to.pathname}`).toBe("https://discord.com/oauth2/authorize");
    expect(Object.fromEntries(s.to.searchParams)).toEqual({
      client_id: APP,
      response_type: "code",
      scope: "identify role_connections.write",
      redirect_uri: REDIRECT,
      state: s.state,
    });
    expect(s.state.length).toBeGreaterThanOrEqual(20);
    expect(s.setCookie).toContain("HttpOnly");
    expect(s.setCookie).toContain("SameSite=Lax");
    expect(s.setCookie).toContain("Path=/api/discord/oauth");
    expect(s.setCookie).toContain("Max-Age=600");
    expect(roles.verifyState(decodeURIComponent(s.cookie.slice("wr_doauth=".length)))).toMatchObject({ state: s.state, userId: ids.cas, intent: "link" });
  });
});

describe("callback", () => {
  beforeAll(() => redirectRegistered());

  test("callback: links a new account, stores encrypted tokens and pushes", async () => {
    const me = async () => (await (await req("/api/me/discord", cookies.anna)).json()) as { linked: unknown; roles: boolean; oauthReady: boolean };
    expect(await me()).toMatchObject({ linked: null, roles: false, oauthReady: true });

    const s = await start(cookies.anna, "link");
    fakeDiscord({
      [`POST ${TOKEN}`]: () => tokenSet("anna"),
      "GET /api/v10/users/@me": () => discordUser("4001", "anna_dc", "Anna D"),
      [`PUT ${PUSH}`]: echo,
    });
    const before = Date.now();
    const r = await callback(`code=c0de&state=${s.state}`, `${cookies.anna}; ${s.cookie}`);
    expect(r.status).toBe(302);
    expect(r.location).toBe(`${connected("ok")}&intent=link`);
    expect(r.setCookie.some((c) => c.startsWith("wr_doauth=;") && c.includes("Max-Age=0"))).toBe(true);

    expect(form(calls.find((c) => c.path === TOKEN))).toEqual({ client_id: APP, client_secret: SECRET, grant_type: "authorization_code", code: "c0de", redirect_uri: REDIRECT });
    expect(calls.find((c) => c.path === "/api/v10/users/@me")?.auth).toBe("Bearer at-anna");
    expect(identity.linkForUser(ids.anna)?.discordUserId).toBe("4001");

    const row = oauthRow("4001")!;
    expect(row.userId).toBe(ids.anna);
    expect(row.accessToken).not.toContain("at-anna");
    expect(decrypt(row.accessToken)).toBe("at-anna");
    expect(decrypt(row.refreshToken)).toBe("rt-anna");
    expect(row.scope).toBe("identify role_connections.write");
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 604800_000);
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 604800_000);

    expect(pushes()).toHaveLength(1);
    expect(pushes()[0]!.auth).toBe("Bearer at-anna");
    const body = JSON.parse(pushes()[0]!.body);
    expect(body).toEqual({ platform_name: "Windesheim Readers", platform_username: "Anna", metadata: { level: "1", xp: "0", streak: "0", badges: "0", student: "1" } });
    expect(row.lastPushed).toEqual(body);

    expect(await me()).toMatchObject({ linked: { discordName: "Anna D" }, roles: true, oauthReady: true });
  });

  test("callback: an account linked to someone else → status=taken", async () => {
    user("dr-bram");
    expect(identity.linkDiscordAccount("dr-bram", { id: "4002", username: "bram_dc" })).toEqual({ status: "linked" });
    const s = await start(cookies.cas);
    fakeDiscord({ [`POST ${TOKEN}`]: () => tokenSet("cas"), "GET /api/v10/users/@me": () => discordUser("4002", "bram_dc"), [`PUT ${PUSH}`]: echo });
    const r = await callback(`code=c0de&state=${s.state}`, `${cookies.cas}; ${s.cookie}`);
    expect(r.location).toBe(connected("taken"));
    expect(identity.linkForUser("dr-bram")?.discordUserId).toBe("4002");
    expect(identity.linkForUser(ids.cas)).toBeNull();
    expect(oauthRow("4002")).toBeNull();
    expect(pushes()).toHaveLength(0);
  });

  test("callback: user cancelled → status=cancelled", async () => {
    const s = await start(cookies.cas);
    fakeDiscord({});
    const r = await callback(`error=access_denied&error_description=The+resource+owner+or+authorization+server+denied+the+request&state=${s.state}`, `${cookies.cas}; ${s.cookie}`);
    expect(r.status).toBe(302);
    expect(r.location).toBe(connected("cancelled"));
    expect(r.setCookie.some((c) => c.startsWith("wr_doauth=;"))).toBe(true);
    expect(calls).toHaveLength(0);
  });

  test("callback: no state cookie → status=expired", async () => {
    const s = await start(cookies.cas);
    fakeDiscord({ [`POST ${TOKEN}`]: () => tokenSet("cas"), "GET /api/v10/users/@me": () => discordUser("4009", "cas_dc"), [`PUT ${PUSH}`]: echo });
    // Finished in another browser: the session is there, the state cookie isn't.
    const r = await callback(`code=c0de&state=${s.state}`, cookies.cas);
    expect(r.status).toBe(302);
    expect(r.location).toBe(connected("expired"));
    expect(calls).toHaveLength(0);
    expect(identity.linkForUser(ids.cas)).toBeNull();
  });

  test("callback: logged out in between, someone else's, an old or a mismatched state → status=expired", async () => {
    const s = await start(cookies.cas);
    fakeDiscord({ [`POST ${TOKEN}`]: () => tokenSet("cas"), "GET /api/v10/users/@me": () => discordUser("4009", "cas_dc"), [`PUT ${PUSH}`]: echo });
    // Logged out: the state cookie but no session. Never a 401.
    expect(await callback(`code=c0de&state=${s.state}`, s.cookie)).toMatchObject({ status: 302, location: connected("expired") });
    // Another student's session with this state cookie.
    expect((await callback(`code=c0de&state=${s.state}`, `${cookies.dirk}; ${s.cookie}`)).location).toBe(connected("expired"));
    // A state that doesn't match the cookie.
    expect((await callback("code=c0de&state=something-else", `${cookies.cas}; ${s.cookie}`)).location).toBe(connected("expired"));
    // A cookie older than 10 minutes.
    const old = roles.signState({ state: "old-state", userId: ids.cas, intent: "roles", exp: Date.now() - 1000 });
    expect((await callback("code=c0de&state=old-state", `${cookies.cas}; wr_doauth=${old}`)).location).toBe(connected("expired"));
    // A cookie we never signed.
    expect((await callback("code=c0de&state=x", `${cookies.cas}; wr_doauth=x.y`)).location).toBe(connected("expired"));
    expect(calls).toHaveLength(0);
    expect(identity.linkForUser(ids.cas)).toBeNull();
  });

  test("callback: Discord refusing the code or unreachable → status=error, never a 500", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      let s = await start(cookies.cas);
      fakeDiscord({ [`POST ${TOKEN}`]: () => Response.json({ error: "invalid_grant", error_description: 'Invalid "code" in request.' }, { status: 400 }) });
      expect(await callback(`code=used&state=${s.state}`, `${cookies.cas}; ${s.cookie}`)).toMatchObject({ status: 302, location: connected("error") });

      s = await start(cookies.cas);
      fakeDiscord({});
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (new URL(new Request(input, init).url).hostname === "discord.com") throw new TypeError("fetch failed");
        return realFetch(input, init);
      }) as unknown as typeof fetch;
      expect(await callback(`code=c0de&state=${s.state}`, `${cookies.cas}; ${s.cookie}`)).toMatchObject({ status: 302, location: connected("error") });

      s = await start(cookies.cas);
      expect(await callback(`state=${s.state}`, `${cookies.cas}; ${s.cookie}`)).toMatchObject({ status: 302, location: connected("error") });
      expect(identity.linkForUser(ids.cas)).toBeNull();
      // Logged for the admin page, without the code.
      expect(logged.mock.calls.length).toBeGreaterThan(0);
      expect(JSON.stringify(logged.mock.calls)).not.toContain("used");
    } finally {
      logged.mockRestore();
    }
  });

  test("callback: replaces the user's previous Discord account and drops its roles", async () => {
    expect(identity.linkDiscordAccount(ids.dirk, { id: "4003", username: "dirk_old" })).toEqual({ status: "linked" });
    seedRow("4003", ids.dirk, "old");
    const s = await start(cookies.dirk);
    fakeDiscord({
      [`POST ${TOKEN}`]: () => tokenSet("new"),
      "GET /api/v10/users/@me": () => discordUser("4004", "dirk_new"),
      [`PUT ${PUSH}`]: echo,
      [`POST ${REVOKE}`]: () => Response.json({}),
    });
    const r = await callback(`code=c0de&state=${s.state}`, `${cookies.dirk}; ${s.cookie}`);
    expect(r.location).toBe(`${connected("ok")}&intent=roles`);
    expect(identity.linkForUser(ids.dirk)?.discordUserId).toBe("4004");
    expect(oauthRow("4004")?.userId).toBe(ids.dirk);

    await until(() => !oauthRow("4003"));
    const drop = pushes().find((c) => c.auth === "Bearer at-old")!;
    expect(JSON.parse(drop.body)).toEqual({ metadata: {} });
    expect(form(calls.find((c) => c.path === REVOKE))).toMatchObject({ token: "rt-old", client_id: APP, client_secret: SECRET });
    expect(pushes().find((c) => c.auth === "Bearer at-new")).toBeDefined();
  });
});

describe("push", () => {
  test("push: skips an unchanged payload", async () => {
    user("dr-eva", { nickname: "Eva" });
    stats("dr-eva", { xp: 120, streak: 3, lastActiveDay: dayKey() });
    db.insert(schema.userBadge).values({ userId: "dr-eva", badge: "first_quiz" }).run();
    identity.linkDiscordAccount("dr-eva", { id: "4010", username: "eva_dc" });
    seedRow("4010", "dr-eva", "eva");
    fakeDiscord({ [`PUT ${PUSH}`]: echo });

    expect(await roles.pushRoles("4010")).toBe("pushed");
    expect(pushes()[0]!.auth).toBe("Bearer at-eva");
    expect(JSON.parse(pushes()[0]!.body)).toEqual({ platform_name: "Windesheim Readers", platform_username: "Eva", metadata: { level: "2", xp: "120", streak: "3", badges: "1", student: "1" } });

    expect(await roles.pushRoles("4010")).toBe("unchanged");
    expect(calls).toHaveLength(1);

    // Hidden from the leaderboard: the site name is no longer shown in Discord.
    db.update(schema.user).set({ showOnLeaderboard: false }).where(eq(schema.user.id, "dr-eva")).run();
    expect(await roles.pushRoles("4010")).toBe("pushed");
    expect(JSON.parse(pushes()[1]!.body)).toEqual({ platform_name: "Windesheim Readers", metadata: { level: "2", xp: "120", streak: "3", badges: "1", student: "1" } });

    expect(await roles.pushRoles("4999")).toBe("none");
  });

  test("push: refreshes an expired token first", async () => {
    user("dr-fenna");
    identity.linkDiscordAccount("dr-fenna", { id: "4011", username: "fenna_dc" });
    seedRow("4011", "dr-fenna", "old", { expiresAt: Date.now() - 1000 });
    fakeDiscord({ [`POST ${TOKEN}`]: () => tokenSet("fresh"), [`PUT ${PUSH}`]: echo });
    const before = Date.now();

    expect(await roles.pushRoles("4011")).toBe("pushed");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`POST ${TOKEN}`, `PUT ${PUSH}`]);
    expect(form(calls[0])).toEqual({ client_id: APP, client_secret: SECRET, grant_type: "refresh_token", refresh_token: "rt-old" });
    expect(calls[1]!.auth).toBe("Bearer at-fresh");
    const row = oauthRow("4011")!;
    expect(decrypt(row.accessToken)).toBe("at-fresh");
    expect(decrypt(row.refreshToken)).toBe("rt-fresh");
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 604800_000);
  });

  test("push: a revoked refresh deletes the row", async () => {
    user("dr-gert");
    identity.linkDiscordAccount("dr-gert", { id: "4012", username: "gert_dc" });
    seedRow("4012", "dr-gert", "old", { expiresAt: Date.now() - 1000 });
    fakeDiscord({ [`POST ${TOKEN}`]: () => Response.json({ error: "invalid_grant" }, { status: 400 }), [`PUT ${PUSH}`]: echo });

    expect(await roles.pushRoles("4012")).toBe("dropped");
    expect(oauthRow("4012")).toBeNull();
    expect(pushes()).toHaveLength(0);
  });

  test("push: Discord down keeps the row for a later try", async () => {
    user("dr-hans");
    identity.linkDiscordAccount("dr-hans", { id: "4013", username: "hans_dc" });
    seedRow("4013", "dr-hans", "old", { expiresAt: Date.now() - 1000 });
    fakeDiscord({ [`POST ${TOKEN}`]: () => new Response("upstream", { status: 502 }) });
    const err = await roles.pushRoles("4013").then(() => null, (e: unknown) => String(e));
    expect(err).not.toBeNull();
    // Errors end up in the admin's log: never with a token in them.
    expect(err).not.toContain("rt-old");
    expect(err).not.toContain("at-old");
    expect(oauthRow("4013")).not.toBeNull();

    user("dr-hanna");
    identity.linkDiscordAccount("dr-hanna", { id: "4014", username: "hanna_dc" });
    seedRow("4014", "dr-hanna", "two");
    fakeDiscord({ [`PUT ${PUSH}`]: () => Response.json({ message: "You are being rate limited.", retry_after: 1, global: false }, { status: 429 }) });
    await expect(roles.pushRoles("4014")).rejects.toThrow();
    expect(oauthRow("4014")?.lastPushed).toBeNull();
  });
});

describe("keeping roles fresh", () => {
  test("awardXpOnly notifies onXpChanged listeners, a throwing listener doesn't break it", async () => {
    user("dr-ivo");
    const seen: string[] = [];
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const offBad = onXpChanged(() => {
      throw new Error("boom");
    });
    const off = onXpChanged((id) => seen.push(id));
    try {
      expect((await awardXpOnly("dr-ivo", 10, "test")).xp).toBe(10);
      expect(seen).toEqual(["dr-ivo"]);
      off();
      expect((await awardXpOnly("dr-ivo", 5, "test")).xp).toBe(15);
      expect(seen).toEqual(["dr-ivo"]);
    } finally {
      offBad();
      off();
      errors.mockRestore();
    }
  });

  test("an XP change pushes that student's roles a minute later", async () => {
    user("dr-jet");
    user("dr-kees");
    identity.linkDiscordAccount("dr-jet", { id: "4020", username: "jet_dc" });
    seedRow("4020", "dr-jet", "jet");
    fakeDiscord({ [`PUT ${PUSH}`]: echo });
    jest.useFakeTimers();
    try {
      roles.pushSoon("dr-jet");
      roles.pushSoon("dr-jet");
      roles.pushSoon("dr-kees"); // no role connection: nothing to do
      jest.advanceTimersByTime(59_000);
      expect(calls).toHaveLength(0);
      jest.advanceTimersByTime(1_000);
    } finally {
      jest.useRealTimers();
    }
    await until(() => pushes().length > 0);
    expect(pushes()[0]!.auth).toBe("Bearer at-jet");
  });

  test("the daily job at 00:05 Amsterdam pushes a streak that ended, once a day", async () => {
    user("dr-lot");
    identity.linkDiscordAccount("dr-lot", { id: "4021", username: "lot_dc" });
    stats("dr-lot", { xp: 40, streak: 4, lastActiveDay: "2027-03-10" });
    // Pushed on the 11th, when the streak was alive.
    const pushedThen = { platform_name: "Windesheim Readers", platform_username: "dr-lot", metadata: { level: "1", xp: "40", streak: "4", badges: "0", student: "1" } };
    fakeDiscord({ [`PUT ${PUSH}`]: echo });
    try {
      setSystemTime(new Date("2027-03-11T23:02:00Z")); // 00:02 on the 12th in Amsterdam
      seedRow("4021", "dr-lot", "lot", { lastPushed: pushedThen });
      await roles.dailyRolesTick();
      expect(calls).toHaveLength(0);

      setSystemTime(new Date("2027-03-11T23:06:00Z")); // 00:06
      await roles.dailyRolesTick();
      expect(pushes()).toHaveLength(1);
      expect(JSON.parse(pushes()[0]!.body).metadata.streak).toBe("0");

      setSystemTime(new Date("2027-03-12T08:00:00Z")); // later that day: already done
      db.update(schema.discordOauth).set({ lastPushed: null }).where(eq(schema.discordOauth.discordUserId, "4021")).run();
      await roles.dailyRolesTick();
      expect(pushes()).toHaveLength(1);
    } finally {
      setSystemTime();
    }
  });
});

describe("unlinking", () => {
  test("unlink drops the role connection", async () => {
    identity.linkDiscordAccount(ids.finn, { id: "4030", username: "finn_dc" });
    seedRow("4030", ids.finn, "finn");
    fakeDiscord({ [`PUT ${PUSH}`]: echo, [`POST ${REVOKE}`]: () => Response.json({}) });

    // On the site (profile page).
    expect((await req("/api/me/discord", cookies.finn, "DELETE")).status).toBe(200);
    await until(() => !oauthRow("4030"));
    expect(pushes()).toHaveLength(1);
    expect(pushes()[0]!.auth).toBe("Bearer at-finn");
    expect(JSON.parse(pushes()[0]!.body)).toEqual({ metadata: {} });
    expect(form(calls.find((c) => c.path === REVOKE))).toMatchObject({ token: "rt-finn", client_id: APP, client_secret: SECRET });

    // In Discord (/unlink).
    identity.linkDiscordAccount(ids.finn, { id: "4031", username: "finn_dc2" });
    seedRow("4031", ids.finn, "finn2");
    expect(identity.unlinkDiscord("4031")).toBe(true);
    await until(() => !oauthRow("4031"));
    expect(pushes().map((c) => c.auth)).toEqual(["Bearer at-finn", "Bearer at-finn2"]);
  });
});
