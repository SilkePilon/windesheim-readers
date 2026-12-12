// The bot's pictures ("scenes"): every scene renders a PNG with alt text, long or odd text
// never breaks a render, and renders stay fast. How they look is checked by eye with
// `bun scripts/discord-scenes.tsx <dir>`.
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { copy } from "../server/discord/i18n";
import { drawable } from "../server/og/render";
import { shapesFor } from "../server/discord/shapes";
import {
  answerScene,
  bannerScene,
  cardScene,
  cardsDoneScene,
  kmScene,
  leaderboardScene,
  lessonScene,
  linkedScene,
  listenEndScene,
  lobbyScene,
  nowPlayingScene,
  podiumScene,
  profileScene,
  questionScene,
  quizResultScene,
  renderScene,
  revealScene,
} from "../server/discord/scenes";
import { BANNER_COVERS, bannerBoxes } from "../server/discord/scenes/banner";
import { siteLine } from "../server/discord/scenes/battle";
import { fitRow, fitValue } from "../server/discord/scenes/parts";
import { fitText, lineCount, lookFor } from "../server/discord/scenes/theme";
import type { Person, Scene } from "../server/discord/scenes/types";

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
const isPng = (png: Buffer) => PNG_MAGIC.every((b, i) => png[i] === b);
/** Width and height from the IHDR chunk (bytes 16–23). */
const size = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** A real 1×1 PNG, standing in for a fetched Discord avatar. */
const AVATAR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const silke: Person = { id: "1", name: "Silke", avatar: AVATAR };
const jesse: Person = { id: "2", name: "jesse", avatar: null };
const noor: Person = { id: "3", name: "Noor", avatar: null };
const odd: Person = { id: "4", name: "Ŝtudent 学生 🎉🎉", avatar: null };

const fixtures: [string, () => Promise<Scene>][] = [
  ["question", () => questionScene({ theme: "battle", chips: ["Vraag 3 / 10", "1.1A · Bedrijfskunde"], prompt: "Welke discipline hoort NIET bij bedrijfskunde?", kind: "choice", options: ["Psychologie", "Economie", "Astronomie", "Sociologie"], shapes: shapesFor("mc", 4) }, "nl")],
  ["reveal", () => revealScene({ theme: "battle", chips: ["Vraag 3 / 10"], prompt: "Welke discipline hoort NIET bij bedrijfskunde?", options: ["Psychologie", "Economie", "Astronomie", "Sociologie"], shapes: shapesFor("mc", 4), correct: [2], picks: [[jesse], [], [silke, noor], []], summary: "2 van 3 goed" }, "nl")],
  ["answer", () => answerScene({ theme: "quiz", chips: ["Vraag 2 / 5"], prompt: "Hoe heet de wetenschap van de sterren?", yours: "Astrologie", right: "Astronomie", correct: false }, "nl")],
  ["lobby", () => lobbyScene({ title: "1.1A Bedrijfskunde", chips: ["10 vragen", "30 s"], players: [silke, jesse, noor], hostId: "1", code: "123456", site: "readers.example.nl", ready: false }, "nl")],
  ["podium", () => podiumScene({ title: "1.1A Bedrijfskunde", top: [{ person: silke, points: 2450 }, { person: jesse, points: 2100 }, { person: noor, points: 1980 }], players: 5 }, "nl")],
  ["quizResult", () => quizResultScene({ lesson: "1.1A Bedrijfskunde", score: 4, total: 5, xp: 40, dots: [true, true, false, true, true] }, "nl")],
  ["card", () => cardScene({ side: "front", chips: ["1.1A", "Kaart 3 / 10"], front: "Wat is een stakeholder?", isNew: true }, "nl")],
  ["cardsDone", () => cardsDoneScene({ title: "Klaar met herhalen!", reviewed: 12, xp: 30 }, "nl")],
  ["nowPlaying", () => nowPlayingScene({ cover: "1.1", title: "Introductie gebruikersinteractie", part: 2, parts: 7, listeners: [silke, jesse], paused: false, checkpoint: false }, "nl")],
  ["listenEnd", () => listenEndScene({ cover: "Week 3", title: "Introductie gebruikersinteractie", parts: 7 }, "nl")],
  ["profile", () => profileScene({ person: jesse, level: 3, levelName: "Stagiair", progress: 0.58, weekRank: 4, xp: 293, streak: 2, weekXp: 110, badges: 7 }, "nl")],
  ["leaderboard", () => leaderboardScene({ range: "8 – 14 dec", rows: [{ rank: 1, person: silke, xp: 340 }, { rank: 2, person: jesse, xp: 210 }] }, "nl")],
  ["lesson", () => lessonScene({ code: "1.1A", title: "Bedrijfskunde", reader: "Organisatie", week: 1, terms: 12, audio: true }, "nl")],
  ["km", () => kmScene({ name: "Kennismeting 1", date: "vr 19 dec", daysLeft: 12, readers: [{ title: "Organisatie", questions: 24, score: 72 }] }, "nl")],
  ["linked", () => linkedScene({ person: silke, site: "Windesheim Readers" }, "nl")],
];

describe("discord scenes", () => {
  test("every scene renders a 1200-wide PNG with alt text", async () => {
    for (const [name, render] of fixtures) {
      const scene = await render();
      expect({ name, png: isPng(scene.png) }).toEqual({ name, png: true });
      expect({ name, width: size(scene.png).width }).toEqual({ name, width: 1200 });
      expect({ name, alt: scene.alt.length > 0 }).toEqual({ name, alt: true });
    }
  });

  test("question alt text names the prompt and every option", async () => {
    const scene = await questionScene({ theme: "battle", chips: ["Vraag 3 / 10"], prompt: "Wat is X?", kind: "choice", options: ["A1", "B2", "C3", "D4"], shapes: shapesFor("mc", 4) }, "nl");
    for (const part of ["Wat is X?", "A1", "B2", "C3", "D4"]) expect(scene.alt).toContain(part);
  });

  test("long text and six options still render", async () => {
    const prompt = "Welke bewering over de systeemtheorie klopt het best? ".repeat(6).slice(0, 300);
    const options = ["Organisaties", "Mensen", "Processen", "Systemen", "Omgevingen", "Strategieën"].map((w) => `${w} ${"die informatie uitwisselen met hun omgeving ".repeat(3)}`.slice(0, 120));
    const players = Array.from({ length: 24 }, (_, i): Person => ({ ...odd, id: `p${i}`, name: `${odd.name} ${"x".repeat(10)}${i}`.slice(0, 30) }));
    const scenes = [
      await questionScene({ theme: "daily", title: "Vraag van de dag", chips: ["12 dec", prompt.slice(0, 80)], prompt, kind: "choice", options, shapes: shapesFor("mc", 6) }, "nl"),
      await questionScene({ theme: "quiz", chips: ["Vraag 1 / 5"], prompt, kind: "order", items: options }, "en"),
      await revealScene({ theme: "battle", chips: ["Vraag 3 / 10"], prompt, options, shapes: shapesFor("mc", 6), correct: [0, 3], picks: options.map(() => players), summary: "3 van 24 goed" }, "nl"),
      await revealScene({ theme: "daily", chips: ["12 dec"], prompt, options: ["Waar", "Niet waar"], shapes: shapesFor("tf", 2), correct: [0], percents: [0, 0], summary: "0 van 0 goed" }, "nl"),
      await answerScene({ theme: "checkpoint", chips: ["Checkpoint"], prompt, yours: options[0]!, right: options[1]!, correct: false }, "en"),
      await lobbyScene({ title: prompt, chips: options.slice(0, 3), players, hostId: "p0", code: "123456", site: "readers.example.nl/battle", ready: true }, "nl"),
      await podiumScene({ title: prompt, top: players.slice(0, 3).map((person, i) => ({ person, points: 99999 - i })), players: 24 }, "nl"),
      await cardScene({ side: "back", chips: options.slice(0, 2), front: prompt, back: prompt, isNew: true }, "nl"),
      await nowPlayingScene({ cover: "Week 12", title: prompt, part: 40, parts: 40, listeners: players, paused: true, checkpoint: true }, "nl"),
      await profileScene({ person: odd, level: 99, levelName: options[0]!, progress: 1.5, weekRank: 1234, xp: 1234567, streak: 365, weekXp: 99999, badges: 120 }, "en"),
      await leaderboardScene({ range: "8 – 14 dec", rows: players.slice(0, 10).map((person, i) => ({ rank: i + 1, person, xp: 123456 - i })) }, "nl"),
      await kmScene({ name: prompt, date: "vr 19 dec", daysLeft: 0, readers: options.map((title, i) => ({ title, questions: 999, score: i % 2 ? null : 100 })) }, "nl"),
      await lessonScene({ code: "10.12B", title: prompt, reader: options[0]!, week: 12, terms: 0, audio: false }, "en"),
      await linkedScene({ person: odd, site: options[0]! }, "en"),
    ];
    for (const scene of scenes) expect(isPng(scene.png)).toBe(true);
  });

  test("empty lists still render", async () => {
    const scenes = [
      await lobbyScene({ title: "Alles door elkaar", chips: [], players: [], hostId: "", code: "123456", site: "readers.example.nl", ready: false }, "nl"),
      await podiumScene({ title: "Battle", top: [], players: 0 }, "nl"),
      await leaderboardScene({ range: "8 – 14 dec", rows: [] }, "nl"),
      await kmScene({ name: "Kennismeting 1", date: "vr 19 dec", daysLeft: null, readers: [] }, "nl"),
      await quizResultScene({ lesson: "1.1A", score: 0, total: 0, xp: null, dots: [] }, "en"),
      await nowPlayingScene({ cover: "1.1", title: "Les", part: 1, parts: 1, listeners: [], paused: false, checkpoint: false }, "en"),
      await revealScene({ theme: "battle", chips: [], prompt: "Wat is X?", options: ["A", "B", "C", "D"], shapes: shapesFor("mc", 4), correct: [1], picks: [[], [], [], []], counts: [0, 0, 0, 0], summary: "0 van 0 goed" }, "nl"),
    ];
    for (const scene of scenes) expect(isPng(scene.png)).toBe(true);
  });

  test("a broken avatar falls back to the initial instead of failing the picture", async () => {
    for (const avatar of ["data:image/png;base64,Zm9vYmFy", "data:image/png;base64,@@@@", "data:image/jpeg;base64,/9j/4AAQ", "https://cdn.example/a.png"]) {
      const scene = await profileScene({ person: { id: "9", name: "Mila", avatar }, level: 1, levelName: "Starter", progress: 0, weekRank: null, xp: 0, streak: 0, weekXp: 0, badges: 0 }, "nl");
      expect(isPng(scene.png)).toBe(true);
    }
  });

  test("a warm render stays well under a second", async () => {
    const [, render] = fixtures[0]!;
    await render();
    const t = performance.now();
    await render();
    expect(performance.now() - t).toBeLessThan(1000);
  });

  test("bannerScene renders at 1360×480", async () => {
    const scene = await bannerScene({ width: 1360, height: 480 }, "nl");
    expect(isPng(scene.png)).toBe(true);
    expect(size(scene.png)).toEqual({ width: 1360, height: 480 });
    expect(scene.alt.length).toBeGreaterThan(0);
  });

  test("renderScene clips alt text to 1024 characters", async () => {
    const node = createElement("div", { style: { display: "flex", width: 10, height: 10, background: "#fff" } });
    const long = await renderScene(node, { width: 10, height: 10 }, "a".repeat(2000), "x.png");
    expect(long.alt.length).toBe(1024);
    expect(long.name).toBe("x.png");
    const short = await renderScene(node, { width: 10, height: 10 }, "kort");
    expect(short).toMatchObject({ alt: "kort", name: "scene.png" });
  });
});

describe("chip rows", () => {
  test("a row of short chips drops the last chip instead of cutting them all", () => {
    expect(fitRow([190, 190, 190, 190], 600, 14)).toEqual([190, 190, 190]);
  });

  test("only the long chips shrink, to one shared width", () => {
    expect(fitRow([150, 160, 600], 700, 14)).toEqual([150, 160, 362]);
    expect(fitRow([150, 500, 600], 800, 14)).toEqual([150, 311, 311]);
  });
});

describe("stat numbers", () => {
  test("a number too wide for its tile is shortened, one that fits stays exact", () => {
    const nl = copy("nl").scenes;
    expect(fitValue(nl.num(1234567), nl.short(1234567), 262)).toBe(nl.short(1234567));
    expect(fitValue(nl.num(293), nl.short(293), 262)).toBe("293");
    // Intl puts a no-break space before "mln."; drawable() draws it as a plain one.
    expect(drawable(nl.short(1234567))).toBe("1,2 mln.");
    expect(copy("en").scenes.short(1234567)).toBe("1.2m");
  });
});

describe("text fitting", () => {
  test("short text keeps the largest size, long text shrinks to the floor and clamps", () => {
    expect(fitText("Astronomie", { family: "body", width: 490, max: 44, min: 40, lines: 3 })).toEqual({ size: 44, lines: 1 });
    expect(fitText("woord ".repeat(100), { family: "body", width: 490, max: 44, min: 40, lines: 3 })).toEqual({ size: 40, lines: 3 });
  });

  test("a word wider than the box counts as several lines", () => {
    // 60 "W"s in Nunito at 40 px are ~2700 px wide: at least five 490 px lines.
    expect(fitText("W".repeat(60), { family: "body", width: 490, max: 40, min: 40, lines: 9 }).lines).toBeGreaterThanOrEqual(5);
  });

  test("the size never goes below the floor, and the lines stay within the limit", () => {
    for (const s of ["", "Astronomie", "woord ".repeat(200), "W".repeat(300)])
      for (const width of [40, 490, 1104])
        for (const height of [undefined, 1, 500])
          for (const [max, min] of [[56, 40], [44, 40], [40, 40], [30, 40]] as const) {
            const f = fitText(s, { family: "head", width, max, min, lines: 3, height });
            expect({ s: s.slice(0, 12), width, height, max, size: f.size >= min }).toEqual({ s: s.slice(0, 12), width, height, max, size: true });
            expect(f.lines >= 1 && f.lines <= 3).toBe(true);
          }
  });
});

describe("alt text", () => {
  const nl = copy("nl").scenes;
  const prompt = "Welke bewering over de systeemtheorie klopt het best? ".repeat(6).slice(0, 300);
  const options = ["Organisaties", "Mensen", "Processen", "Systemen", "Omgevingen", "Strategieën"].map((w) => `${w} ${"die informatie uitwisselen met hun omgeving ".repeat(3)}`.slice(0, 120));
  const mc6 = shapesFor("mc", 6);
  const crowd = Array.from({ length: 24 }, (_, i): Person => ({ id: `p${i}`, name: `Ŝtudent 学生 🎉🎉 ${"x".repeat(10)}${i}`.slice(0, 30), avatar: null }));
  /** Every option is in the list with a fair share of its text: its shape, then (after its tally, if any) at least its first 30 characters. */
  const namesEvery = (alt: string) => {
    for (const [i, o] of options.entries()) expect(alt).toMatch(new RegExp(`${nl.shapes[mc6[i]!]}[^;]*: ${o.slice(0, 30)}`));
  };

  test("a 300-character question with six 120-character options names every option within 1024 characters", async () => {
    const scene = await questionScene({ theme: "daily", title: "Vraag van de dag", chips: ["12 dec"], prompt, kind: "choice", options, shapes: mc6 }, "nl");
    expect(scene.alt.length).toBeLessThanOrEqual(1024);
    expect(scene.alt).toContain(prompt.trim());
    namesEvery(scene.alt);
    // The options are clipped, not dropped.
    expect(scene.alt).toContain("…");
  });

  test("a long reveal gives the right answer and the score before the list, and still names every option", async () => {
    const scene = await revealScene({ theme: "battle", chips: ["Vraag 3 / 10"], prompt, options, shapes: mc6, correct: [3], picks: options.map(() => crowd), summary: "3 van 24 goed" }, "nl");
    expect(scene.alt.length).toBeLessThanOrEqual(1024);
    const list = scene.alt.indexOf(nl.shapes[mc6[0]!]);
    expect(list).toBeGreaterThan(-1);
    for (const part of [nl.rightAnswer(options[3]!), "3 van 24 goed"]) {
      expect(scene.alt).toContain(part);
      expect(scene.alt.indexOf(part)).toBeLessThan(list);
    }
    namesEvery(scene.alt);
  });

  test("a reveal names your own pick, even with long options", async () => {
    const scene = await revealScene({ theme: "quiz", chips: ["Vraag 2 / 5"], prompt, options, shapes: mc6, correct: [3], mine: 4, summary: "Helaas" }, "nl");
    expect(scene.alt).toContain(nl.yourPick(options[4]!.trim()));
  });

  test("a reveal gives each option's share when percentages are given", async () => {
    const scene = await revealScene({ theme: "daily", title: "Vraag van de dag", chips: ["vr 12 dec"], prompt: "Een organisatie is een open systeem.", options: ["Waar", "Niet waar"], shapes: shapesFor("tf", 2), correct: [0], percents: [62, 38], summary: "8 van 13 goed" }, "nl");
    expect(scene.alt).toContain("62%");
    expect(scene.alt).toContain("38%");
  });

  test("counts are drawn as whole numbers: NaN, Infinity and negatives as 0", async () => {
    const counts = [Number.NaN, -1, 2.6, Number.POSITIVE_INFINITY];
    const scene = await revealScene({ theme: "battle", chips: [], prompt: "Wat is X?", options: ["A", "B", "C", "D"], shapes: shapesFor("mc", 4), correct: [2], counts, summary: "1 van 3 goed" }, "nl");
    expect(isPng(scene.png)).toBe(true);
    expect(scene.alt).not.toMatch(/NaN|Infinity|-1/);
    expect(scene.alt).toContain(nl.votes(3));
    expect(scene.alt.split(nl.votes(0)).length - 1).toBe(3);
  });
});

describe("lobby address", () => {
  // The code card's inside is 382 px wide.
  test("the address under the join code is never cut: it shrinks to the 30 px floor, then shows just the host", () => {
    for (const [site, text] of [
      ["readers.windesheim.nl", "readers.windesheim.nl"],
      ["readers.windesheim.nl/b", "readers.windesheim.nl/b"],
      ["readers.windesheim.nl/battle", "readers.windesheim.nl"],
      ["https://readers.windesheim.nl/battle/482913", "readers.windesheim.nl"],
      ["localhost:5173/battle", "localhost:5173/battle"],
    ] as const) {
      const s = siteLine(site, 382);
      expect({ site, text: s.text, size: s.size >= 30, lines: s.lines }).toEqual({ site, text, size: true, lines: 1 });
      expect({ site, fits: lineCount(s.text, "body", s.size, 382) <= 1 }).toEqual({ site, fits: true });
    }
  });

  test("a host too long for one line wraps instead of being cut", () => {
    const s = siteLine("https://bedrijfskunde-groep-a.readers.windesheim.nl/battle", 382);
    expect(s).toEqual({ text: "bedrijfskunde-groep-a.readers.windesheim.nl", size: 30, lines: 2 });
    expect(lineCount(s.text, "body", s.size, 382)).toBe(2);
  });
});

describe("banner", () => {
  /** How far a circle's centre is from the nearest point of a box. */
  const distance = (c: { x: number; y: number }, b: { left: number; top: number; right: number; bottom: number }) =>
    Math.hypot(Math.max(b.left - c.x, 0, c.x - b.right), Math.max(b.top - c.y, 0, c.y - b.bottom));

  test("the words and the gold tile stay inside the banner and clear of Discord's avatar and '…' button", () => {
    expect(BANNER_COVERS).toEqual([
      { x: 128, y: 230, r: 104 },
      { x: 617, y: 54, r: 36 },
    ]);
    for (const loc of ["nl", "en"] as const) {
      const boxes = bannerBoxes(loc);
      for (const [name, box] of Object.entries(boxes)) {
        expect({ loc, name, inside: box.left >= 0 && box.top >= 0 && box.right <= 680 && box.bottom <= 240 }).toEqual({ loc, name, inside: true });
        for (const c of BANNER_COVERS) expect({ loc, name, cover: c.x, clear: distance(c, box) > c.r }).toEqual({ loc, name, cover: c.x, clear: true });
      }
    }
  });
});

describe("contrast", () => {
  /** The alpha of an rgba() colour (1 for an opaque one). */
  const alpha = (c: string) => Number(/,\s*([\d.]+)\s*\)$/.exec(c)?.[1] ?? 1);

  test("a wrong answer's words stay at least 70% opaque on every reveal backdrop", () => {
    for (const theme of ["battle", "quiz", "checkpoint", "daily"] as const) expect({ theme, alpha: alpha(lookFor(theme).dim.fg) >= 0.7 }).toEqual({ theme, alpha: true });
  });
});
