import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";

runMigrations();
const { jumpRow, panelView, checkpointView, onListenCommand } = await import("../server/discord/handlers/listen");
const { dailyBody, dailyForm, dailyPercents, dailyView, refreshDaily, viewOf } = await import("../server/discord/handlers/daily");
const { editKeep, resetEditKeep, sceneMessage } = await import("../server/discord/ui");
const { setClient } = await import("../server/discord/client");
const { copy } = await import("../server/discord/i18n");
const { nowPlayingScene } = await import("../server/discord/scenes");

const parts = (n: number, titled: boolean) => Array.from({ length: n }, (_, i) => ({ n: i + 1, title: titled ? `Titel van deel ${i + 1}` : "" }));
const count = (c: unknown): number => {
  const j = c as { components?: unknown[]; accessory?: unknown };
  return 1 + (j.components ?? []).reduce<number>((n, x) => n + count(x), 0) + (j.accessory ? 1 : 0);
};
const texts = (c: unknown): string[] => {
  const j = c as { type?: number; content?: string; components?: unknown[] };
  return [...(j.type === 10 ? [j.content ?? ""] : []), ...(j.components ?? []).flatMap(texts)];
};
const ids = (c: unknown): string[] => {
  const j = c as { custom_id?: string; components?: unknown[] };
  return [...(j.custom_id ? [j.custom_id] : []), ...(j.components ?? []).flatMap(ids)];
};
function limits(msg: ReturnType<typeof sceneMessage>) {
  const json = msg.components.map((c) => c.toJSON());
  expect(json.reduce((n, c) => n + count(c), 0)).toBeLessThanOrEqual(40);
  expect(json.flatMap(texts).join("").length).toBeLessThanOrEqual(4000);
  for (const id of json.flatMap(ids)) expect(id.length).toBeLessThanOrEqual(100);
  return json;
}

describe("daily form", () => {
  test("/daily has no options and opens a form with three fields", async () => {
    const { commandDefinitions } = await import("../server/discord/commands");
    const def = commandDefinitions().find((d) => d.name === "daily") as { options?: unknown[] };
    expect(def.options ?? []).toHaveLength(0);
    const m = dailyForm({ channelId: "123", hour: 9, enabled: true, loc: "nl" }).toJSON() as any;
    expect(m.components).toHaveLength(3);
    expect(m.components.every((l: any) => l.type === 18)).toBe(true);
    const time = m.components[1].component;
    expect(time.options).toHaveLength(18);
    expect(time.options[0].value).toBe("06:00");
    expect(time.options[17].value).toBe("23:00");
    expect(time.options.find((o: any) => o.default).value).toBe("09:00");
    expect(m.components[0].component.default_values).toEqual([{ id: "123", type: "channel" }]);
    expect(m.components[2].component.options.find((o: any) => o.default).value).toBe("on");
  });
});

describe("listening panel", () => {
  test('jump select lists "Deel N" for lessons and "N · titel" for episodes, at most 25', () => {
    const c = copy("nl");
    const lesson = jumpRow("g1", parts(5, false), 0, c).toJSON() as any;
    expect(lesson.components[0].placeholder).toBe("Spring naar een deel…");
    expect(lesson.components[0].options.map((o: any) => o.label)).toEqual(["Deel 1", "Deel 2", "Deel 3", "Deel 4", "Deel 5"]);
    const ep = jumpRow("g1", parts(3, true), 0, c).toJSON() as any;
    expect(ep.components[0].options[1].label).toBe("2 · Titel van deel 2");
    const long = jumpRow("g1", parts(40, true), 30, c).toJSON() as any;
    const opts = long.components[0].options;
    expect(opts).toHaveLength(25);
    expect(opts.map((o: any) => o.value)).toContain("30");
    expect(new Set(opts.map((o: any) => o.value)).size).toBe(25);
    expect(jumpRow("g1", [{ n: 1, title: "x".repeat(300) }], 0, c).toJSON().components[0].options[0].label.length).toBeLessThanOrEqual(100);
  });

  test("now-playing, checkpoint and daily payloads stay within Discord's limits", async () => {
    const c = copy("nl");
    const base = { guildId: "1234567890123456", voiceChannelId: "9876543210987654", sitePath: "/lesson/abc", hasLessons: true, chapters: parts(40, true), index: 39, endsAt: Date.now() + 60_000, paused: false, checkpointActive: false, checkpointsOn: true };
    for (const state of [base, { ...base, paused: true }, { ...base, checkpointActive: true }]) {
      const v = panelView(state, c);
      const scene = await nowPlayingScene({ cover: "1.1", title: "T".repeat(300), part: 40, parts: 40, listeners: [], paused: state.paused, checkpoint: state.checkpointActive }, "nl");
      const json = limits(sceneMessage({ scene, ...v }));
      expect(json.length).toBe(1 + v.blocks.length + 3);
    }
    const q = { prompt: "P".repeat(300), data: { type: "mc" as const, options: Array.from({ length: 6 }, (_, i) => `Optie ${i} ${"x".repeat(120)}`), answer: 2, explanation: "" } };
    const cp = await checkpointView({ guildId: "1234567890123456", token: "abcdef", q, endsAt: Date.now() + 20_000, loc: "nl" });
    limits(sceneMessage(cp));
    const view = { guildId: "1234567890123456", day: "2026-12-12", prompt: q.prompt, data: q.data, lesson: { code: "1.1", title: "Les" }, counts: [0, 0, 0, 0, 0, 0], total: 0, correct: 0, closed: false, closesAt: Date.now() + 1e6 };
    limits(sceneMessage(await dailyView(view, "nl")));
    limits(sceneMessage(await dailyView({ ...view, closed: true, data: { ...q.data, explanation: "E".repeat(900) } }, "nl")));
  });

  test("a question with more than six options shows six buttons, each with its shape", async () => {
    const data = { type: "mc" as const, options: Array.from({ length: 8 }, (_, i) => `Optie ${i + 1}`), answer: 1, explanation: "" };
    const daily = dailyBody({ guildId: "g", day: "2026-12-12", prompt: "P", data, lesson: null, counts: [0, 0, 0, 0, 0, 0], total: 0, correct: 0, closed: false, closesAt: Date.now() + 1e6 }, "nl");
    const cp = await checkpointView({ guildId: "g", token: "t", q: { prompt: "P", data }, endsAt: Date.now() + 1e4, loc: "nl" });
    for (const rows of [daily.rows, cp.rows]) {
      const json = rows.map((r) => r.toJSON() as any);
      const buttons = json.flatMap((r) => r.components);
      expect(buttons).toHaveLength(6);
      expect(buttons.every((b: any) => !!b.emoji?.name)).toBe(true);
      expect(json.every((r) => r.components.length <= 5)).toBe(true);
    }
  });

  test("a right answer beyond the sixth option shows in the last place; its button sends that place", async () => {
    const { emo } = await import("../server/discord/emoji");
    const { checkpointOptions } = await import("../server/discord/handlers/listen");
    const data = { type: "mc" as const, options: ["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"], answer: 7, explanation: "" };
    const daily = dailyBody({ guildId: "g", day: "2026-12-12", prompt: "P", data, lesson: null, counts: [0, 0, 0, 0, 0, 0], total: 0, correct: 0, closed: false, closesAt: Date.now() + 1e6 }, "nl");
    const cp = await checkpointView({ guildId: "g", token: "t", q: { prompt: "P", data }, endsAt: Date.now() + 1e4, loc: "nl" });
    for (const [rows, prefix] of [
      [daily.rows, "wr:daily:ans:g:2026-12-12:"],
      [cp.rows, "wr:listen:ans:g:t:"],
    ] as const) {
      const buttons = rows.flatMap((r) => (r.toJSON() as any).components);
      expect(buttons.map((b: any) => b.label)).toEqual(["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Hotel"]);
      expect(buttons.at(-1).custom_id).toBe(`${prefix}5`);
      expect(buttons.at(-1).emoji.name).toBe(emo.shapeBtn("star").name);
    }
    // The checkpoint grades a pick by its place: the right one is the sixth.
    expect(checkpointOptions(data, copy("nl")).right).toBe(5);
  });

  test("daily reveal with no answers shows 0% everywhere", async () => {
    expect(dailyPercents([0, 0, 0, 0])).toEqual([0, 0, 0, 0]);
    expect(dailyPercents([6, 3, 3])).toEqual([50, 25, 25]);
    const view = { guildId: "g", day: "2026-12-12", prompt: "Waar?", data: { type: "tf" as const, answer: true, explanation: "" }, lesson: null, counts: [0, 0], total: 0, correct: 0, closed: true, closesAt: 0 };
    const m = await dailyView(view, "nl");
    expect(m.blocks.join("\n")).toContain("Niemand antwoordde");
    expect(m.scene?.alt).toContain("0%");
    expect((await dailyView(view, "en")).blocks.join("\n")).toContain("Nobody answered");
  });

  test("daily shares always add up to 100", () => {
    // Rounded one by one these give 101, 99 and 102.
    expect(dailyPercents([3, 3, 2])).toEqual([38, 37, 25]);
    expect(dailyPercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(dailyPercents([1, 1, 1, 1, 1, 1])).toEqual([17, 17, 17, 17, 16, 16]);
    // The biggest leftover gets the extra point, not the first option.
    expect(dailyPercents([1, 2, 4])).toEqual([14, 29, 57]);
    expect(dailyPercents([0, 7, 0])).toEqual([0, 100, 0]);
    // Answers on no option (old wrong multiple-choice ones) keep their share hidden: the right
    // option shows what "8 van 12 goed" says, not 100%.
    expect(dailyPercents([8, 0, 0, 0], 12)).toEqual([67, 0, 0, 0]);
    expect(dailyPercents([0, 0], 3)).toEqual([0, 0]);
    for (let total = 1; total <= 30; total++) {
      for (let a = 0; a <= total; a++) {
        for (let hidden = 0; a + hidden <= total; hidden++) {
          const shares = dailyPercents([a, total - a - hidden], total);
          const rest = 100 - shares[0]! - shares[1]!;
          expect(rest).toBeGreaterThanOrEqual(Math.floor((hidden * 100) / total));
          expect(rest).toBeLessThanOrEqual(Math.ceil((hidden * 100) / total));
        }
      }
    }
    for (let total = 1; total <= 40; total++) {
      for (let a = 0; a <= total; a++) {
        for (let b = 0; a + b <= total; b++) {
          const shares = dailyPercents([a, b, total - a - b, 0]);
          expect(shares.reduce((s, n) => s + n, 0)).toBe(100);
          expect(shares[3]).toBe(0);
        }
      }
    }
  });

  test("an explanation with line breaks is quoted whole, on one line", async () => {
    const data = { type: "tf" as const, answer: true, explanation: "Eerste regel.\n\nTweede regel." };
    const view = { guildId: "g", day: "2026-12-12", prompt: "Waar?", data, lesson: null, counts: [1, 0], total: 1, correct: 1, closed: true, closesAt: 0 };
    const quote = (await dailyView(view, "nl")).blocks.find((b) => b.startsWith("> "));
    expect(quote).toBe("> Eerste regel. Tweede regel.");
  });
});

test("a listening session that can't start says so privately: the public reply is removed", async () => {
  const calls: string[] = [];
  const sent: { content?: string; flags?: number }[] = [];
  const i = {
    channelId: "c-fail",
    member: { voice: { channel: { id: "vc-fail" } } },
    options: { getString: () => "l:no-such-lesson" },
    deferred: false,
    replied: false,
    async deferReply() {
      calls.push("deferReply");
      this.deferred = true;
    },
    async editReply(b: never) {
      calls.push("editReply");
      sent.push(b);
      return {};
    },
    async deleteReply() {
      calls.push("deleteReply");
    },
    async followUp(b: never) {
      calls.push("followUp");
      sent.push(b);
      return {};
    },
  };
  const ctx = { me: { discordId: "9200", userId: null, name: "Gast", isAdmin: false, locale: null, participant: { id: "discord:9200", name: "Gast", guest: true } }, loc: "nl", c: copy("nl"), guildId: "g-fail", guildLoc: "nl" };
  await onListenCommand(i as never, ctx as never);
  expect(calls).toEqual(["deferReply", "deleteReply", "followUp"]);
  expect(sent.at(-1)!.flags! & 64).toBe(64);
});

describe("daily posts and answers from before v1.5", () => {
  const G = "dl-guild";
  db.insert(schema.reader).values({ id: "dl-reader", title: "DL Reader", fileName: "dl.pdf", status: "ready", published: true }).onConflictDoNothing().run();
  db.insert(schema.lesson).values({ id: "dl-lesson", readerId: "dl-reader", code: "1.1A", title: "Les", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).onConflictDoNothing().run();
  db.insert(schema.question)
    .values([
      { id: "dl-mc", lessonId: "dl-lesson", type: "mc", prompt: "Welke?", data: { type: "mc", options: ["A", "B", "C", "D"], answer: 2, explanation: "" } },
      { id: "dl-tf-true", lessonId: "dl-lesson", type: "tf", prompt: "Waar?", data: { type: "tf", answer: true, explanation: "" } },
      { id: "dl-tf-false", lessonId: "dl-lesson", type: "tf", prompt: "Onwaar?", data: { type: "tf", answer: false, explanation: "" } },
      { id: "dl-hotel", lessonId: "dl-lesson", type: "mc", prompt: "Welk woord?", data: { type: "mc", options: ["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"], answer: 7, explanation: "" } },
    ])
    .onConflictDoNothing()
    .run();
  afterAll(() => {
    db.delete(schema.reader).where(eq(schema.reader.id, "dl-reader")).run(); // its questions and daily posts go with it
    db.delete(schema.discordDailyAnswer).where(eq(schema.discordDailyAnswer.guildId, G)).run();
    db.delete(schema.discordEvent).where(eq(schema.discordEvent.guildId, G)).run();
  });
  const post = (day: string, questionId: string, extra: { messageId?: string; closed?: boolean } = {}) => {
    db.insert(schema.discordDaily).values({ guildId: G, day, channelId: "c1", questionId, ...extra }).run();
    return () => viewOf(db.select().from(schema.discordDaily).where(eq(schema.discordDaily.day, day)).get()!)!;
  };
  /** [correct, choice] per person; choice null: answered before v1.5 stored it. */
  const answer = (day: string, rows: [boolean, number | null][]) =>
    db.insert(schema.discordDailyAnswer).values(rows.map(([correct, choice], k) => ({ guildId: G, day, discordUserId: `${day}-${k}`, correct, choice }))).run();

  test("answers without a choice count: right ones on the right option, wrong true/false ones on the other", async () => {
    // Multiple choice, C is right: three old right answers, two old wrong ones (on no option), two new ones.
    const mc = post("2026-12-01", "dl-mc", { closed: true });
    answer("2026-12-01", [[true, null], [true, null], [true, null], [false, null], [false, null], [false, 0], [true, 2]]);
    expect(mc().counts).toEqual([1, 0, 4, 0]);
    expect([mc().total, mc().correct]).toEqual([7, 4]);
    // The shares are of all seven answers: C has 4 of 7 (57%, as "4 van 7 goed" says); the two old wrong ones keep their 29% hidden.
    expect(dailyPercents(mc().counts, mc().total)).toEqual([14, 0, 57, 0]);
    const alt = (await dailyView(mc(), "nl")).scene!.alt;
    expect(alt).toContain("57%");
    expect(alt).not.toContain("80%");
    // True/false shows [Waar, Niet waar]. Waar is right: two old right, three old wrong, one new wrong.
    const yes = post("2026-12-02", "dl-tf-true", { closed: true });
    answer("2026-12-02", [[true, null], [true, null], [false, null], [false, null], [false, null], [false, 1]]);
    expect(yes().counts).toEqual([2, 4]);
    expect([yes().total, yes().correct]).toEqual([6, 2]);
    // Niet waar is right: the same answers land the other way round.
    const no = post("2026-12-03", "dl-tf-false", { closed: true });
    answer("2026-12-03", [[true, null], [true, null], [false, null], [false, null], [false, null], [false, 0]]);
    expect(no().counts).toEqual([4, 2]);
    expect([no().total, no().correct]).toEqual([6, 2]);
  });

  test("a right answer beyond the sixth option: its button counts as right and the post counts it there", async () => {
    const { onDailyButton } = await import("../server/discord/handlers/daily");
    const view = post("2026-12-05", "dl-hotel");
    const click = async (discordId: string, value: number) => {
      const replies: { content: string }[] = [];
      const ctx = { me: { discordId, userId: null, name: "Gast", isAdmin: false, locale: null, participant: { id: `discord:${discordId}`, name: "Gast", guest: true } }, loc: "nl", c: copy("nl"), guildId: G, guildLoc: "nl" };
      await onDailyButton({ reply: async (b: { content: string }) => void replies.push(b), deferUpdate: async () => {} } as never, ctx as never, ["ans", G, "2026-12-05", String(value)]);
      return replies[0]!.content;
    };
    // Hotel shows as the sixth option (place 5); Alfa is the first.
    expect(await click("dl-1", 5)).toContain("Goed!");
    expect(await click("dl-2", 0)).toContain("Helaas");
    const rows = db.select().from(schema.discordDailyAnswer).where(eq(schema.discordDailyAnswer.day, "2026-12-05")).all();
    expect(rows.map((r) => [r.discordUserId, r.correct, r.choice]).sort()).toEqual([
      ["dl-1", true, 5],
      ["dl-2", false, 0],
    ]);
    // An answer from before v1.5 that was right lands on the right option too.
    answer("2026-12-05", [[true, null]]);
    expect(view().counts).toEqual([1, 0, 0, 0, 0, 2]);
    expect([view().total, view().correct]).toEqual([3, 2]);
    const closed = await dailyView({ ...view(), closed: true }, "nl");
    expect(closed.scene?.alt).toContain("Goed antwoord: Hotel");
  });

  test("a post without a picture gets one with a single full edit, and later edits still keep pictures", async () => {
    resetEditKeep();
    post("2026-12-04", "dl-mc", { messageId: "m1" });
    const edits: any[] = [];
    const resolved = { components: [{ toJSON: () => ({ type: 12, items: [{ media: { url: "attachment://scene.png", attachment_id: "77" } }] }) }] };
    // A v1.4 post: text and buttons only. Discord refuses a gallery pointing at a picture it lacks.
    const msg = {
      attachments: new Map(),
      edit: async (p: any) => {
        edits.push(p);
        if (!p.files?.length && msg.attachments.size === 0) throw Object.assign(new Error("Invalid Form Body"), { status: 400 });
        return resolved;
      },
    };
    setClient({ channels: { fetch: async () => ({ isTextBased: () => true, messages: { fetch: async () => msg } }) } } as never);
    try {
      await refreshDaily({ guildId: G, day: "2026-12-04" });
      expect(edits).toHaveLength(1);
      expect(edits[0].files).toHaveLength(1);
      expect(edits[0].attachments).toEqual([]);
      // Nothing was learned about Discord: a post with its picture still gets the cheap edit.
      const later: any[] = [];
      const scene = { png: Buffer.from([1]), name: "scene.png", alt: "x" };
      await editKeep(async (p) => (later.push(p), resolved as never), scene, { blocks: ["x"] });
      expect(later[0].files).toBeUndefined();
    } finally {
      setClient(null);
      resetEditKeep();
    }
  });
});
