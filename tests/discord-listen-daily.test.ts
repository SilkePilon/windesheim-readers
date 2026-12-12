import { describe, expect, test } from "bun:test";
import { runMigrations } from "../server/db";

runMigrations();
const { jumpRow, panelView, checkpointView } = await import("../server/discord/handlers/listen");
const { dailyForm, dailyPercents, dailyView } = await import("../server/discord/handlers/daily");
const { sceneMessage } = await import("../server/discord/ui");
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

  test("daily reveal with no answers shows 0% everywhere", async () => {
    expect(dailyPercents([0, 0, 0, 0])).toEqual([0, 0, 0, 0]);
    expect(dailyPercents([6, 3, 3])).toEqual([50, 25, 25]);
    const view = { guildId: "g", day: "2026-12-12", prompt: "Waar?", data: { type: "tf" as const, answer: true, explanation: "" }, lesson: null, counts: [0, 0], total: 0, correct: 0, closed: true, closesAt: 0 };
    const m = await dailyView(view, "nl");
    expect(m.blocks.join("\n")).toContain("Niemand antwoordde");
    expect(m.scene?.alt).toContain("0%");
    expect((await dailyView(view, "en")).blocks.join("\n")).toContain("Nobody answered");
  });
});
