import { afterAll, beforeAll, describe, expect, jest, mock, test } from "bun:test";
import { MessageFlags } from "discord.js";
import { desc, eq, gte, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";

runMigrations();
// No network: avatars fall back to the initial circle at once.
const realFetch = globalThis.fetch;
globalThis.fetch = (() => Promise.reject(new Error("offline"))) as never;
// The database is shared with the test files that run later: everything this file adds is
// removed again (an upcoming kennismeting left here would be "the active one" for them).
let firstEvent = 0;
let discordSetting: { value: string } | undefined;
beforeAll(() => {
  firstEvent = (db.select({ id: schema.discordEvent.id }).from(schema.discordEvent).orderBy(desc(schema.discordEvent.id)).limit(1).get()?.id ?? 0) + 1;
  discordSetting = db.select({ value: schema.setting.value }).from(schema.setting).where(eq(schema.setting.key, "discord")).get();
});
afterAll(() => {
  globalThis.fetch = realFetch;
  db.delete(schema.kennismetingReader).where(eq(schema.kennismetingReader.kmId, "km1")).run();
  db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, "km1")).run();
  // With their stats, XP and Discord links; the reader with its lesson and audio (cascades).
  db.delete(schema.user).where(inArray(schema.user.id, ["m-anna", "m-bo", "m-cas"])).run();
  db.delete(schema.reader).where(eq(schema.reader.id, "mr")).run();
  db.delete(schema.discordEvent).where(gte(schema.discordEvent.id, firstEvent)).run();
  db.delete(schema.discordLinkCode).where(inArray(schema.discordLinkCode.discordUserId, ["8001", "8002", "8101", "8102", "8103", "8201"])).run();
  // The banner test records its upload in the bot's settings.
  if (discordSetting) db.update(schema.setting).set({ value: discordSetting.value }).where(eq(schema.setting.key, "discord")).run();
  else db.delete(schema.setting).where(eq(schema.setting.key, "discord")).run();
});
// People can be made to fail, to test the confirmation fallback.
const realAvatars = await import("../server/discord/avatars");
let peopleFails = false;
const realPeople = realAvatars.people;
mock.module("../server/discord/avatars", () => ({ ...realAvatars, people: (...a: Parameters<typeof realPeople>) => (peopleFails ? Promise.reject(new Error("boom")) : realPeople(...a)) }));
const misc = await import("../server/discord/handlers/misc");
const { copy } = await import("../server/discord/i18n");
const { setCommandIds } = await import("../server/discord/ui");
const { syncBanner } = await import("../server/discord/bot");
const { commandDefinitions } = await import("../server/discord/commands");
const { createLinkCode, confirmLinkCode } = await import("../server/discord/identity");
const { setClient } = await import("../server/discord/client");
const { getSync } = await import("../server/discord/config");

type Payload = { components?: { toJSON(): unknown }[]; files?: { name?: string; description?: string }[]; content?: string };

/** A fake interaction that records every message the handler sends. */
function fake(user: { id: string; username: string }, options: Record<string, unknown> = {}) {
  const sent: Payload[] = [];
  const calls: string[] = [];
  const defers: unknown[] = [];
  const rec = async (p: Payload) => void sent.push(p);
  const i = {
    user: { ...user, globalName: null },
    isButton: () => false,
    deferred: false,
    replied: false,
    options: { getUser: () => null, getString: (k: string) => (options[k] as string) ?? null },
    reply: async (p: Payload) => (calls.push("reply"), rec(p)),
    deferReply: async (o: unknown) => void (calls.push("defer"), defers.push(o)),
    editReply: async (p: Payload) => (calls.push("edit"), rec(p)),
  };
  return { i: i as never, sent, calls, defers };
}

const ctxFor = (discordId: string, userId: string | null, name: string) => ({
  me: { discordId, userId, name, isAdmin: false, locale: null, participant: { id: userId ?? `discord:${discordId}`, name, guest: !userId } },
  loc: "nl" as const,
  c: copy("nl"),
  guildId: "g1",
  guildLoc: "nl" as const,
});

const walk = (n: unknown, fn: (o: Record<string, unknown>) => void): void => {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, fn));
  if (!n || typeof n !== "object") return;
  fn(n as Record<string, unknown>);
  Object.values(n).forEach((x) => walk(x, fn));
};
const analyse = (p: Payload) => {
  const top = (p.components ?? []).map((c) => c.toJSON() as { type: number; content?: string });
  let components = 0;
  let chars = 0;
  walk(top, (o) => {
    if (typeof o.type === "number") components++;
    if (o.type === 10) chars += String(o.content).length;
  });
  const texts = top.filter((c) => c.type === 10).map((c) => c.content ?? "");
  return { top, components, chars, texts, alt: p.files?.[0]?.description ?? "" };
};
const expectPicture = (p: Payload) => {
  const a = analyse(p);
  expect(a.top[0]!.type).toBe(12); // a media gallery first
  expect(a.components).toBeLessThanOrEqual(40);
  expect(a.chars).toBeLessThanOrEqual(4000);
  expect(p.files?.length).toBe(1);
  expect(a.alt.length).toBeGreaterThan(0);
  return a;
};

beforeAll(() => {
  const u = (id: string, name: string, extra: Partial<typeof schema.user.$inferInsert> = {}) =>
    db.insert(schema.user).values({ id, name, email: `${id}@student.windesheim.nl`, ...extra }).run();
  u("m-anna", "Anna Visible");
  u("m-bo", "Bo Hidden", { showOnLeaderboard: false });
  u("m-cas", "Cas Visible");
  const link = (id: string, d: string) => db.insert(schema.discordLink).values({ discordUserId: d, userId: id, discordName: id }).run();
  link("m-anna", "9001");
  link("m-bo", "9002");
  link("m-cas", "9003");
  for (const [uid, d, xp] of [["m-anna", "9001", 120], ["m-bo", "9002", 300], ["m-cas", "9003", 40]] as const) {
    db.insert(schema.userStats).values({ userId: uid, xp: xp * 3, streak: 4 }).run();
    db.insert(schema.xpEvent).values({ id: `ev-${uid}`, userId: uid, amount: xp, reason: "quiz" }).run();
    db.insert(schema.discordEvent).values({ guildId: "g1", discordUserId: d, kind: "command" }).run();
  }
  db.insert(schema.reader).values({ id: "mr", title: "Reader Een", fileName: "r.pdf", status: "ready", published: true }).run();
  db.insert(schema.lesson).values({ id: "ml", readerId: "mr", code: "1.1A", title: "Een les", week: 2, position: 0, startPage: 1, endPage: 2, status: "ready", keyPoints: ["Punt een", "Punt twee ".repeat(30)] }).run();
  db.insert(schema.lessonAudio).values({ lessonId: "ml", chapters: [{ title: "x", start: 0 }] } as never).run();
});

describe("discord misc surfaces", () => {
  test("profile, leaderboard, lesson, kennismeting, linked and help payloads stay within Discord's limits and start with a picture", async () => {
    const anna = ctxFor("9001", "m-anna", "Anna Visible");
    const guest = ctxFor("7777", null, "Gast");

    const p1 = fake({ id: "9001", username: "anna" });
    await misc.onProfile(p1.i, anna);
    expectPicture(p1.sent.at(-1)!);

    const p2 = fake({ id: "7777", username: "gast" });
    await misc.onProfile(p2.i, guest);
    const g = expectPicture(p2.sent.at(-1)!);
    expect(g.texts.join("\n")).toContain("/link");

    const lb = fake({ id: "9001", username: "anna" });
    await misc.onLeaderboard(lb.i, anna);
    expectPicture(lb.sent.at(-1)!);

    const ls = fake({ id: "9001", username: "anna" }, { lesson: "ml" });
    await misc.onLesson(ls.i, anna);
    const l = expectPicture(ls.sent.at(-1)!);
    expect(l.texts.join("\n")).toContain("Punt een");

    db.insert(schema.kennismeting).values({ id: "km1", name: "Kennismeting 1", date: Date.now() + 5 * 86400e3 }).run();
    db.insert(schema.kennismetingReader).values({ kmId: "km1", readerId: "mr", questions: 20, position: 0, dpdSubject: "Reader Een" }).run();
    const km = fake({ id: "9001", username: "anna" });
    await misc.onKm(km.i, anna);
    expectPicture(km.sent.at(-1)!);

    const hp = fake({ id: "9001", username: "anna" });
    await misc.onHelp(hp.i, anna);
    expectPicture(hp.sent.at(-1)!);

    // Linked: the /link reply is turned into the picture the moment the site confirms.
    const lk = fake({ id: "8001", username: "newbie" });
    await misc.onLink(lk.i, ctxFor("8001", null, "newbie"));
    const code = createLinkCode({ id: "8001", username: "newbie" }).code;
    await misc.announceLinked(code, "8001", "Nina", "nl"); // not pending (new code): falls to the DM path, must not throw
    const pending = fake({ id: "8002", username: "p" });
    await misc.onLink(pending.i, ctxFor("8002", null, "p"));
    const row = db.select().from(schema.discordLinkCode).all().find((r) => r.discordUserId === "8002")!;
    await misc.announceLinked(row.code, "8002", "Pia", "nl");
    expectPicture(pending.sent.at(-1)!);
    void confirmLinkCode;
  });

  test("help mentions commands once their ids are known", async () => {
    const hp = fake({ id: "9001", username: "anna" });
    setCommandIds([]);
    await misc.onHelp(hp.i, ctxFor("9001", "m-anna", "Anna"));
    const before = analyse(hp.sent.at(-1)!).texts.join("\n");
    expect(before).toContain("`/battle`");
    expect(before).not.toContain("</battle:");
    setCommandIds(commandDefinitions().map((d, n) => ({ id: String(100 + n), name: d.name })));
    await misc.onHelp(hp.i, ctxFor("9001", "m-anna", "Anna"));
    const after = analyse(hp.sent.at(-1)!).texts.join("\n");
    for (const d of commandDefinitions()) expect(after).toMatch(new RegExp(`</${d.name}:\\d+>`));
    expect(after.match(/<\/battle:\d+>/g)?.length).toBe(1);
    setCommandIds([]);
  });

  test("the leaderboard picture leaves out students who opted out", async () => {
    const cas = fake({ id: "9003", username: "cas" });
    await misc.onLeaderboard(cas.i, ctxFor("9003", "m-cas", "Cas Visible"));
    expect(cas.defers[0]).toEqual({}); // the command posts it in the channel
    const a = analyse(cas.sent.at(-1)!);
    expect(a.alt).toContain("Anna");
    expect(a.alt).toContain("Cas");
    expect(a.alt).not.toContain("Bo");
    expect(a.texts.join("\n")).not.toContain("Bo");
    // The opted-out student still sees their own place.
    const bo = fake({ id: "9002", username: "bo" });
    await misc.onLeaderboard(bo.i, ctxFor("9002", "m-bo", "Bo"));
    expect(analyse(bo.sent.at(-1)!).texts.join("\n")).toContain("#1");
    // From the profile's button it is for the clicker only.
    const own = fake({ id: "9003", username: "cas" });
    (own.i as { isButton: () => boolean }).isButton = () => true;
    await misc.onLeaderboard(own.i, ctxFor("9003", "m-cas", "Cas Visible"));
    expect(own.defers[0]).toEqual({ flags: MessageFlags.Ephemeral });
  });

  test("the /link hints are clickable commands once the bot knows them", async () => {
    setCommandIds([{ id: "111", name: "link" }]);
    try {
      const u = fake({ id: "7777", username: "gast" });
      await misc.onUnlink(u.i, ctxFor("7777", null, "Gast"));
      expect(String(u.sent.at(-1)!.content)).toContain("</link:111>");
      for (const loc of ["nl", "en"] as const) expect(copy(loc).common.linkHint("</link:111>")).toContain("</link:111>");
    } finally {
      setCommandIds([]);
    }
  });

  test("syncBanner uploads once per design and application", async () => {
    const calls: Buffer[] = [];
    let fail = true;
    const setBanner = async (b: Buffer) => {
      if (fail) throw new Error("rate limited");
      calls.push(b);
    };
    const client = (app: string) => ({ application: { id: app }, user: { id: app, setBanner } });
    await syncBanner(client("app-1") as never); // fails: recorded, not thrown, not remembered
    expect(getSync("banner")).toBeUndefined();
    fail = false;
    await syncBanner(client("app-1") as never);
    await syncBanner(client("app-1") as never);
    expect(calls.length).toBe(1);
    expect(calls[0]!.subarray(1, 4).toString()).toBe("PNG");
    expect(typeof getSync("banner")).toBe("string");
    // The token moved to another Discord app: that app gets the banner too.
    await syncBanner(client("app-2") as never);
    expect(calls.length).toBe(2);
  });

  test("lesson, kennismeting and help acknowledge before rendering, with the same visibility", async () => {
    const anna = ctxFor("9001", "m-anna", "Anna");
    const ls = fake({ id: "9001", username: "anna" }, { lesson: "ml" });
    await misc.onLesson(ls.i, anna);
    expect(ls.calls).toEqual(["defer", "edit"]);
    expect(ls.defers[0]).toBeUndefined();
    expectPicture(ls.sent.at(-1)!);

    const km = fake({ id: "9001", username: "anna" });
    await misc.onKm(km.i, anna);
    expect(km.calls).toEqual(["defer", "edit"]);
    expect(km.defers[0]).toEqual({ flags: MessageFlags.Ephemeral });
    expectPicture(km.sent.at(-1)!);

    const hp = fake({ id: "9001", username: "anna" });
    await misc.onHelp(hp.i, anna);
    expect(hp.calls).toEqual(["defer", "edit"]);
    expect(hp.defers[0]).toEqual({ flags: MessageFlags.Ephemeral });
    expectPicture(hp.sent.at(-1)!);
  });

  test("help renders its banner once per language", async () => {
    const png = async (loc: "nl" | "en") => {
      const f = fake({ id: "9001", username: "anna" });
      await misc.onHelp(f.i, { ...ctxFor("9001", "m-anna", "Anna"), loc, c: copy(loc) });
      return (f.sent.at(-1)!.files![0] as unknown as { attachment: Buffer }).attachment;
    };
    const nl1 = await png("nl");
    expect(await png("nl")).toBe(nl1);
    expect(await png("en")).not.toBe(nl1);
  });

  test("a /link reply is forgotten once it can't be edited any more, also when no other /link comes", async () => {
    jest.useFakeTimers();
    try {
      const before = misc.pendingLinkCount();
      const lk = fake({ id: "8201", username: "late" });
      await misc.onLink(lk.i, ctxFor("8201", null, "late"));
      expect(misc.pendingLinkCount()).toBe(before + 1);
      jest.advanceTimersByTime(14 * 60_000 - 1_000);
      expect(misc.pendingLinkCount()).toBe(before + 1);
      jest.advanceTimersByTime(2_000);
      expect(misc.pendingLinkCount()).toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a link is confirmed even when the picture fails, and the OAuth path DMs", async () => {
    peopleFails = true;
    try {
      // A pending /link reply is edited with a plain text confirmation.
      const pending = fake({ id: "8101", username: "p" });
      await misc.onLink(pending.i, ctxFor("8101", null, "p"));
      const row = db.select().from(schema.discordLinkCode).all().find((r) => r.discordUserId === "8101")!;
      await misc.announceLinked(row.code, "8101", "Pia", "nl");
      const edited = pending.sent.at(-1)!;
      expect(pending.calls.at(-1)).toBe("edit");
      expect(JSON.stringify(edited.components?.map((c) => c.toJSON()) ?? edited.content)).toContain("Pia");
      expect(edited.files ?? []).toEqual([]);

      // Nothing pending (or OAuth, no code): a DM, also as text.
      const dms: Payload[] = [];
      setClient({ users: { fetch: async () => ({ send: async (p: Payload) => void dms.push(p) }) } } as never);
      await misc.announceLinked(null, "8102", "Quinn", "nl");
      expect(dms.length).toBe(1);
      expect(JSON.stringify(dms[0]!.components?.map((c) => c.toJSON()) ?? dms[0]!.content)).toContain("Quinn");

      // And with a working picture the OAuth path still DMs the picture.
      peopleFails = false;
      await misc.announceLinked(null, "8103", "Rik", "nl");
      expect(dms.length).toBe(2);
      expect(dms[1]!.files?.length).toBe(1);
    } finally {
      peopleFails = false;
      setClient(null);
    }
  });
});
