import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";

runMigrations();
const identity = await import("../server/discord/identity");
const { signActivityToken, verifyActivityToken, participantFor, exchangeCode } = await import("../server/discord/activity");
const config = await import("../server/discord/config");
const { Resampler, synth, RATE } = await import("../server/discord/voice/pcm");
const guilds = await import("../server/discord/guilds");
const { commandDefinitions } = await import("../server/discord/commands");
const { cid, parseCid } = await import("../server/discord/ui");
const { COPY, locOf } = await import("../server/discord/i18n");

const user = (id: string, extra: Partial<typeof schema.user.$inferInsert> = {}) =>
  db.insert(schema.user).values({ id, name: id, email: `${id}@student.windesheim.nl`, ...extra }).onConflictDoNothing().run();

describe("discord link codes", () => {
  test("a code links the Discord account; the user then plays as themselves", () => {
    user("dl-u1", { name: "Anna de Vries" });
    const { code, expiresAt } = identity.createLinkCode({ id: "1001", username: "anna", globalName: "Anna" });
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(identity.identify({ id: "1001", username: "anna" }).participant).toEqual({ id: "discord:1001", name: "anna", guest: true });

    // Typed with a dash and lower case: still the same code.
    const typed = identity.formatCode(code).toLowerCase();
    expect(identity.peekLinkCode(typed)?.discordName).toBe("Anna");
    expect(identity.confirmLinkCode(typed, "dl-u1")).toEqual({ ok: true, discordName: "Anna", discordUserId: "1001" });

    const me = identity.identify({ id: "1001", username: "anna" });
    expect(me.userId).toBe("dl-u1");
    expect(me.participant.guest).toBe(false);
    expect(me.participant.id).toBe("dl-u1");
    // One use only.
    expect(identity.confirmLinkCode(code, "dl-u1")).toEqual({ ok: false, error: "INVALID_CODE" });
  });

  test("a new /link replaces the earlier code; expired codes are refused", () => {
    const first = identity.createLinkCode({ id: "1002", username: "bo" });
    const second = identity.createLinkCode({ id: "1002", username: "bo" });
    expect(identity.peekLinkCode(first.code)).toBeNull();
    expect(identity.peekLinkCode(second.code)).not.toBeNull();
    const later = Date.now() + identity.LINK_CODE_TTL_MS + 1000;
    expect(identity.peekLinkCode(second.code, later)).toBeNull();
    user("dl-u2");
    expect(identity.confirmLinkCode(second.code, "dl-u2", later)).toEqual({ ok: false, error: "INVALID_CODE" });
    expect(identity.peekLinkCode("nope")).toBeNull();
  });

  test("a Discord account linked to someone else is refused; relinking your own replaces it", () => {
    user("dl-u3");
    user("dl-u4");
    const a = identity.createLinkCode({ id: "1003", username: "cas" });
    expect(identity.confirmLinkCode(a.code, "dl-u3").ok).toBe(true);
    const b = identity.createLinkCode({ id: "1003", username: "cas" });
    expect(identity.confirmLinkCode(b.code, "dl-u4")).toEqual({ ok: false, error: "DISCORD_TAKEN" });

    // dl-u3 links a different Discord account: the old link goes.
    const c = identity.createLinkCode({ id: "1004", username: "cas2" });
    expect(identity.confirmLinkCode(c.code, "dl-u3").ok).toBe(true);
    expect(identity.linkForUser("dl-u3")?.discordUserId).toBe("1004");
    expect(identity.identify({ id: "1003", username: "cas" }).userId).toBeNull();
    expect([...identity.linkedUsers(["1003", "1004", "1001"]).entries()].sort()).toEqual([
      ["1001", "dl-u1"],
      ["1004", "dl-u3"],
    ]);

    expect(identity.unlinkUser("dl-u3")?.discordUserId).toBe("1004");
    expect(identity.unlinkDiscord("1004")).toBe(false);
    expect(identity.linkForUser("dl-u3")).toBeNull();
  });

  test("deleting the site user removes the link", () => {
    user("dl-u5");
    const { code } = identity.createLinkCode({ id: "1005", username: "dee" });
    identity.confirmLinkCode(code, "dl-u5");
    db.delete(schema.user).where(eq(schema.user.id, "dl-u5")).run();
    expect(identity.identify({ id: "1005", username: "dee" }).participant.guest).toBe(true);
  });
});

describe("activity tokens", () => {
  test("round trip, tamper and expiry", () => {
    const t = signActivityToken({ d: "2001", name: "Eva" });
    expect(verifyActivityToken(t)?.d).toBe("2001");
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ d: "9999", name: "x", exp: Date.now() + 1e6 })).toString("base64url");
    expect(verifyActivityToken(`${forged}.${sig}`)).toBeNull();
    expect(verifyActivityToken(`${body}.${sig!.slice(0, -2)}`)).toBeNull();
    expect(verifyActivityToken("garbage")).toBeNull();
    expect(verifyActivityToken(t, Date.now() + 3600_000 + 1000)).toBeNull();
  });

  test("the participant is looked up again: a link made since counts", () => {
    const claims = verifyActivityToken(signActivityToken({ d: "2002", name: "Finn" }))!;
    expect(participantFor(claims)).toEqual({ id: "discord:2002", name: "Finn", guest: true });
    user("dl-u6", { name: "Finn Jansen" });
    identity.confirmLinkCode(identity.createLinkCode({ id: "2002", username: "finn" }).code, "dl-u6");
    expect(participantFor(claims)).toMatchObject({ id: "dl-u6", guest: false });
  });
});

describe("pcm", () => {
  const sine = (rate: number, seconds: number) => {
    const n = Math.round(rate * seconds);
    return Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate) * 0.5);
  };

  test("24 kHz mono becomes 48 kHz stereo at the right length, across chunks", () => {
    const r = new Resampler(24_000);
    const src = sine(24_000, 1);
    let bytes = 0;
    for (let i = 0; i < src.length; i += 1152) bytes += r.push([src.subarray(i, i + 1152)]).length;
    const frames = bytes / 4;
    expect(Math.abs(frames - RATE)).toBeLessThan(RATE * 0.002);
  });

  test("no clicks at chunk joins: the output matches one big push", () => {
    const src = sine(44_100, 0.2);
    const whole = new Resampler(44_100).push([src, src]);
    const r = new Resampler(44_100);
    const parts: Buffer[] = [];
    for (let i = 0; i < src.length; i += 1000) parts.push(r.push([src.subarray(i, i + 1000), src.subarray(i, i + 1000)]));
    const joined = Buffer.concat(parts);
    const n = Math.min(whole.length, joined.length) / 2;
    let worst = 0;
    for (let i = 0; i < n - 8; i++) worst = Math.max(worst, Math.abs(whole.readInt16LE(i * 2) - joined.readInt16LE(i * 2)));
    expect(worst).toBeLessThan(200);
  });

  test("loud input is clipped, not wrapped; empty input gives nothing", () => {
    const out = new Resampler(48_000).push([Float32Array.from([2, 2, -2, -2])]);
    expect(out.readInt16LE(0)).toBe(32767);
    expect(out.readInt16LE(out.length - 4)).toBe(-32768);
    expect(new Resampler(48_000).push([new Float32Array(0)]).length).toBe(0);
  });

  test("synth: stereo s16le of the summed note length", () => {
    const b = synth([{ f: 440, ms: 100 }, { f: 0, ms: 50 }]);
    expect(b.length).toBe(Math.round((RATE * 150) / 1000) * 4);
  });
});

describe("guild scope", () => {
  test("a server practises its picked published readers, else all published", () => {
    db.insert(schema.reader)
      .values([
        { id: "dg-r1", title: "AAA Discord R1", fileName: "a.pdf", status: "ready", published: true },
        { id: "dg-r2", title: "AAA Discord R2", fileName: "b.pdf", status: "ready", published: true },
        { id: "dg-r3", title: "AAA Discord R3 draft", fileName: "c.pdf", status: "ready", published: false },
      ])
      .onConflictDoNothing()
      .run();
    db.insert(schema.lesson)
      .values([
        { id: "dg-l1", readerId: "dg-r1", code: "9.1A", title: "Marketing", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" },
        { id: "dg-l2", readerId: "dg-r2", code: "9.2A", title: "Finance", week: 2, position: 0, startPage: 1, endPage: 2, status: "ready" },
        { id: "dg-l3", readerId: "dg-r3", code: "9.3A", title: "Draft", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" },
      ])
      .onConflictDoNothing()
      .run();

    const all = guilds.readersInScope("g-none").map((r) => r.id);
    expect(all).toContain("dg-r1");
    expect(all).toContain("dg-r2");
    expect(all).not.toContain("dg-r3");

    guilds.upsertGuild({ id: "g1", name: "Klas 1A", icon: null });
    expect(guilds.guildSettings("g1")).toEqual(guilds.DEFAULT_GUILD_SETTINGS);
    guilds.updateGuildSettings("g1", { readerIds: ["dg-r2", "dg-r3"], dailyHour: 14 });
    expect(guilds.guildSettings("g1").dailyHour).toBe(14);
    expect(guilds.readersInScope("g1").map((r) => r.id)).toEqual(["dg-r2"]);
    expect(guilds.lessonsInScope("g1").map((l) => l.id)).toEqual(["dg-l2"]);
    expect(guilds.scopedLesson("g1", "dg-l1")).toBeNull();
    expect(guilds.scopedLesson("g1", "dg-l2")?.readerTitle).toBe("AAA Discord R2");
    expect(guilds.lessonsInScope(null, { search: "marketing" }).map((l) => l.id)).toEqual(["dg-l1"]);

    // Only unpublished readers picked: fall back to everything published.
    guilds.updateGuildSettings("g1", { readerIds: ["dg-r3"] });
    expect(guilds.readersInScope("g1").length).toBe(all.length);

    expect(guilds.updateGuildSettings("g-unknown", { dailyHour: 3 })).toBeNull();
    guilds.markGuildInactive("g1");
    expect(guilds.guildRow("g1")?.active).toBe(false);
    guilds.upsertGuild({ id: "g1", name: "Klas 1A (nieuw)", icon: "abc" });
    expect(guilds.guildRow("g1")).toMatchObject({ active: true, name: "Klas 1A (nieuw)" });
    // Settings survive a rejoin.
    expect(guilds.guildSettings("g1").dailyHour).toBe(14);
  });
});

describe("command definitions", () => {
  const defs = commandDefinitions() as Array<Record<string, unknown> & { name: string; description?: string; options?: Opt[] }>;
  type Opt = { name: string; description: string; options?: Opt[]; choices?: unknown[]; description_localizations?: Record<string, string> };
  const NAME = /^[-_\p{Ll}\p{N}]{1,32}$/u;

  test("names, descriptions and option counts are within Discord's limits", () => {
    expect(new Set(defs.map((d) => d.name)).size).toBe(defs.length);
    const check = (o: Opt) => {
      expect(o.name).toMatch(NAME);
      expect(o.description.length).toBeGreaterThan(0);
      expect(o.description.length).toBeLessThanOrEqual(100);
      for (const d of Object.values(o.description_localizations ?? {})) expect(d.length).toBeLessThanOrEqual(100);
      expect((o.options ?? []).length).toBeLessThanOrEqual(25);
      expect((o.choices ?? []).length).toBeLessThanOrEqual(25);
      for (const c of o.options ?? []) check(c);
    };
    for (const d of defs) {
      check(d as unknown as Opt);
      expect(JSON.stringify(d).length).toBeLessThan(8000);
    }
  });

  test("the expected commands exist", () => {
    const names = defs.map((d) => d.name).sort();
    for (const n of ["battle", "flashcards", "help", "kennismeting", "leaderboard", "link", "listen", "play", "profile", "quiz", "unlink", "daily"]) expect(names).toContain(n);
  });

  test("/daily has no options (the setup is a form) and needs Manage Server", () => {
    const daily = defs.find((d) => d.name === "daily")!;
    expect(daily.options ?? []).toHaveLength(0);
    expect(BigInt(String(daily.default_member_permissions))).toBe(1n << 5n);
  });

  test("/battle has no questions or seconds option", () => {
    // The setup form asks for those; lesson and reader stay as preselects.
    const battle = defs.find((d) => d.name === "battle")!;
    expect((battle.options ?? []).map((o) => o.name)).toEqual(["lesson", "reader"]);
  });
});

describe("ui helpers and copy", () => {
  test("custom ids round trip and refuse to grow past 100 characters", () => {
    expect(parseCid(cid("quiz", "ans", "abc", 2))).toEqual(["quiz", "ans", "abc", "2"]);
    expect(parseCid("other:thing")).toBeNull();
    expect(() => cid("x".repeat(120))).toThrow();
  });

  test("Discord locale → language", () => {
    expect(locOf("nl")).toBe("nl");
    expect(locOf("en-GB")).toBe("en");
    expect(locOf("de")).toBe("en");
    expect(locOf(null)).toBe("en");
  });

  test('copy never abbreviates kennismeting to "KM"', () => {
    const walk = (v: unknown): string[] =>
      typeof v === "string" ? [v] : typeof v === "function" ? [v.toString()] : v && typeof v === "object" ? Object.values(v).flatMap(walk) : [];
    for (const s of [...walk(COPY.nl), ...walk(COPY.en)]) expect(s).not.toMatch(/\bKM\b/);
  });
});

describe("bot config and the Activity code exchange", () => {
  test("secrets are stored encrypted and never shown to the admin page", () => {
    config.updateDiscordConfig({ clientId: "123456789012345678", token: "tok.en.secret", clientSecret: "shh" });
    const stored = db.select().from(schema.setting).all().find((s) => s.key === "discord")!.value;
    expect(stored).not.toContain("tok.en.secret");
    expect(stored).not.toContain("shh");
    expect(config.getDiscordConfig()).toMatchObject({ clientId: "123456789012345678", token: "tok.en.secret", clientSecret: "shh" });
    const pub = JSON.stringify(config.discordConfigPublic());
    expect(pub).not.toContain("tok.en.secret");
    expect(pub).not.toContain("shh");
    expect(config.discordConfigPublic()).toMatchObject({ hasToken: true, hasClientSecret: true });
  });

  test("the application id is read from a bot token", () => {
    const id = "123456789012345678";
    expect(config.clientIdFromToken(`${Buffer.from(id).toString("base64")}.abc.def`)).toBe(id);
    expect(config.clientIdFromToken("nonsense.abc")).toBeUndefined();
  });

  test("exchangeCode: token + user → our signed token; Discord errors map to statuses", async () => {
    const ok: typeof fetch = (async (url: string | URL | Request) =>
      String(url).endsWith("/oauth2/token")
        ? Response.json({ access_token: "at" })
        : Response.json({ id: "3001", username: "gijs", global_name: "Gijs" })) as typeof fetch;
    const r = await exchangeCode("c0de", ok);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.user).toEqual({ id: "3001", username: "gijs", globalName: "Gijs" });
      expect(verifyActivityToken(r.token)).toMatchObject({ d: "3001", name: "Gijs" });
    }
    const bad = (async () => new Response("no", { status: 400 })) as unknown as typeof fetch;
    expect(await exchangeCode("x", bad)).toMatchObject({ ok: false, status: 400, error: "BAD_CODE" });
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await exchangeCode("x", down)).toMatchObject({ ok: false, status: 502 });

    config.updateDiscordConfig({ clientSecret: "" });
    const saved = process.env.DISCORD_CLIENT_SECRET;
    delete process.env.DISCORD_CLIENT_SECRET;
    expect(await exchangeCode("x", ok)).toMatchObject({ ok: false, status: 503, error: "NOT_CONFIGURED" });
    if (saved !== undefined) process.env.DISCORD_CLIENT_SECRET = saved;
  });
});

describe("reading questions aloud", async () => {
  const { readingMs } = await import("../server/discord/voice/reading");
  const question = "Vraag 3. Welke discipline hoort niet bij bedrijfskunde volgens de reader? A: Psychologie. B: Economie. C: Astronomie. D: Sociologie.";

  test("a measured reading fits inside the extra time", () => {
    const extra = readingMs(9_000, question);
    expect(extra).toBeGreaterThan(9_000);
    expect(extra).toBeLessThan(12_000);
  });

  test("no extra time when there is nothing to read (speech failed)", () => {
    expect(readingMs(null, question)).toBe(0);
  });

  test("while the speech is still being made, the estimate follows the text", () => {
    const long = readingMs(undefined, question);
    const short = readingMs(undefined, "Vraag 1. Klopt dit? Waar, niet waar?");
    expect(short).toBeGreaterThan(0);
    expect(long).toBeGreaterThan(short);
    // About 20 words read at a calm pace: well over 6 seconds.
    expect(long).toBeGreaterThan(6_000);
  });
});

describe("redesign contracts", async () => {
  const { capOptions, shapeOf, shapesFor, SHAPE_ORDER } = await import("../server/discord/shapes");

  test("shapes: multiple choice follows the site's order, true/false is Waar=diamond", () => {
    expect(shapesFor("mc", 4)).toEqual(["triangle", "diamond", "circle", "square"]);
    expect(shapesFor("mc", 6)).toEqual(["triangle", "diamond", "circle", "square", "hexagon", "star"]);
    expect(shapesFor("tf", 2)).toEqual(["diamond", "triangle"]);
    expect(SHAPE_ORDER).toHaveLength(6);
  });

  test("shapes: more options than shapes keeps the right answer on screen", () => {
    const eight = ["a", "b", "c", "d", "e", "f", "g", "h"];
    // Six or fewer: all of them, as they are.
    expect(capOptions(["a", "b", "c"], 2)).toEqual({ options: ["a", "b", "c"], index: [0, 1, 2] });
    // The right answer among the first six: the first six.
    expect(capOptions(eight, 5)).toEqual({ options: ["a", "b", "c", "d", "e", "f"], index: [0, 1, 2, 3, 4, 5] });
    // The right answer further down: the first five and the right one, in the last place.
    expect(capOptions(eight, 7)).toEqual({ options: ["a", "b", "c", "d", "e", "h"], index: [0, 1, 2, 3, 4, 7] });
    expect(capOptions(eight, 6)).toEqual({ options: ["a", "b", "c", "d", "e", "g"], index: [0, 1, 2, 3, 4, 6] });
    // An option's shape is that of the place it shows in; one that isn't shown has none.
    expect(shapeOf(eight, 7, 7)).toBe("star");
    expect(shapeOf(eight, 7, 1)).toBe("diamond");
    expect(shapeOf(eight, 7, 5)).toBeNull();
    expect(shapeOf(["a", "b"], 0, 1)).toBe("diamond");
  });

  test("config: sync state round-trips and survives a config update", () => {
    config.setSync("emoji", { a: "1" });
    config.updateDiscordConfig({ enabled: false });
    expect(config.getSync<{ a: string }>("emoji")).toEqual({ a: "1" });
    expect(config.getSync("nothing-here")).toBeUndefined();
  });
});
