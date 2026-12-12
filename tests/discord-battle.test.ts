import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db, runMigrations, schema } from "../server/db";
import { DISCORD_DEFAULT_SECONDS } from "../shared/battle";

runMigrations();
const { battleForm, GamePanels, readSetup, setupOf } = await import("../server/discord/handlers/battle");
const { copy } = await import("../server/discord/i18n");
type BattleSetup = import("../server/discord/handlers/battle").BattleSetup;

// Runs tests/fixtures/discord-battle-check.ts in its own process with a short countdown.
test("battle engine: guests, auto-advance, observers and Activity instances", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wr-discord-battle-"));
  try {
    const proc = Bun.spawn(["bun", join(import.meta.dir, "fixtures/discord-battle-check.ts")], {
      env: { ...process.env, DATABASE_PATH: join(dir, "app.db"), UPLOAD_DIR: join(dir, "uploads"), NODE_ENV: "test", BATTLE_COUNTDOWN_MS: "50" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited, await new Response(proc.stderr).text()).toBe(0);
    const r = JSON.parse(out.trim().split("\n").pop()!);

    expect(r.draftForGuest).toEqual({ ok: false, error: "NO_LESSONS" });
    expect(r.byInstance).toBe(true);
    expect(r.joinB).toBe(true);
    expect(r.joinLinked).toBe(true);
    expect(r.players).toEqual([
      ["discord:111", true],
      ["discord:222", true],
      ["u-linked", false],
    ]);
    expect(r.answerInLobby).toEqual({ ok: false, error: "NOT_PLAYING" });
    expect(r.notInRoom).toEqual({ ok: false, error: "NOT_IN_ROOM" });
    expect(r.badShape).toEqual({ ok: false, error: "BAD_MESSAGE" });
    expect(r.right).toBe(true);
    expect(r.twice).toEqual({ ok: false, error: "ALREADY_ANSWERED" });
    expect(r.wrong).toEqual({ ok: true, correct: false, points: 0 });
    expect(r.revealedAtOnce).toBe(true);
    expect(r.question0).toBe("l");
    expect(r.seenEnd).toBe(true);
    expect(r.sinkGotEnd).toBe(true);
    expect(r.ended).toBe("ended");
    expect(r.instanceAfterEnd).toBeNull();
    expect(r.attempts).toEqual(["u-linked"]);
    expect(r.xp).toBe(true);
    expect(r.guestXp).toBe(0);
    expect(r.hostNotPlayer).toBe(0);
    expect(r.closed).toEqual(["bot"]);
    expect(r.secondGone).toBe(true);
    expect(r.plainDuration).toBe(20_000);
    expect(r.readingDuration).toBe(14_000);
    expect(r.readingAsked).toEqual([0]);
    // Read aloud: 500 for a right answer, a speed bonus of up to 500 counted after the reading
    // over the answer time, and +50 per answer in a streak (each player's first answer here).
    expect(r.readingPoints).toEqual([1000, 1000, 750]);
    // The site (no reading): exactly the old sum, the bonus over the answer time from the start.
    expect(r.plainPoints).toEqual([500 + Math.round((500 * 7_500) / 10_000), 500 + Math.round((500 * 5_000) / 10_000)]);
    expect(r.brokenReading).toEqual({ duration: 10_000, logged: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

// Runs tests/fixtures/discord-board-check.ts: the Discord board through a game, then Stop.
test("discord battle board: the host can stop it during questions and reveals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wr-discord-board-"));
  try {
    const proc = Bun.spawn(["bun", join(import.meta.dir, "fixtures/discord-board-check.ts")], {
      env: { ...process.env, DATABASE_PATH: join(dir, "app.db"), UPLOAD_DIR: join(dir, "uploads"), NODE_ENV: "test", BATTLE_COUNTDOWN_MS: "50" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited, await new Response(proc.stderr).text()).toBe(0);
    const r = JSON.parse(out.trim().split("\n").pop()!);
    expect(r).toEqual({
      questionHasStop: true,
      revealHasStop: true,
      playerRefused: true,
      hostStopped: true,
      defaultSeconds: 30,
      // More options than shapes: six on every question board (of both questions), each with its shape,
      // at most five buttons a row.
      questionsShown: 2,
      answerButtons: 6,
      answerRowsOk: true,
      answerEmoji: true,
      // The right answer is the eighth option: it shows in the last place (the star) and its button sends 7.
      shownAnswers: ["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Hotel"],
      rightButton: { option: 7, star: true },
      revealNamesRight: true,
      playerSeesRight: true,
      reviewItem: { given: "Alfa", givenShape: "triangle", right: "Hotel", rightShape: "star" },
      // Two questions with the same prompt are two mistakes.
      reviewItems: ["Alfa", "Bravo"],
      // A battle from the site: "Nog een battle" keeps its lesson and settings.
      againFromSite: { form: "wr:battle:form:l:l", count: ["5"], seconds: ["10"], difficulty: ["mixed"], extras: ["showScoreboard"] },
      // The host's name keeps its markdown characters as typed.
      hostNameEscaped: true,
      refusalEscaped: true,
      // "Tussenstand" off: no "Hele stand" on reveals and no place in "Jouw spel" until the podium.
      standings: { on: { rankButton: true, place: true }, off: { rankButton: false, place: false } },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

// ---------- the setup form ----------

describe("battle setup form", () => {
  db.insert(schema.reader).values({ id: "bf-r1", title: "Organisatie", fileName: "o.pdf", status: "ready", published: true }).onConflictDoNothing().run();
  db.insert(schema.lesson)
    .values({ id: "bf-l1", readerId: "bf-r1", code: "1.1A", title: "Bedrijfskunde", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" })
    .onConflictDoNothing()
    .run();
  const readers = Array.from({ length: 30 }, (_, k) => ({ id: `r${k}`, title: `Reader ${k}` }));
  type Json = { custom_id: string; title: string; components: Field[] };
  type Field = { type: number; label: string; description?: string; content?: string; component: { type: number; custom_id: string; options: { label: string; value: string; default?: boolean }[] } };
  const json = (o: Parameters<typeof battleForm>[0]) => battleForm(o).toJSON() as unknown as Json;
  const fields = (j: Json) => Object.fromEntries(j.components.filter((c) => c.type === 18).map((c) => [c.component.custom_id, c]));
  const picked = (f: Field) => f.component.options.filter((o) => o.default).map((o) => o.value);

  test("battle form has five fields and the right defaults", () => {
    const j = json({ speech: true, readers, loc: "nl" });
    expect(j.custom_id).toBe("wr:battle:form:all");
    expect(j.title.length).toBeLessThanOrEqual(45);
    expect(j.components).toHaveLength(5);
    expect(j.components.map((c) => c.type)).toEqual([18, 18, 18, 18, 18]);
    const f = fields(j);
    expect(Object.keys(f)).toEqual(["source", "count", "seconds", "difficulty", "extras"]);
    // Waarover: "Alles door elkaar" and the first 24 readers (a select holds 25).
    expect(f.source!.component.type).toBe(3);
    expect(f.source!.component.options).toHaveLength(25);
    expect(f.source!.component.options[0]!.label).toBe(copy("nl").form.all);
    expect(picked(f.source!)).toEqual(["all"]);
    expect(f.count!.component.type).toBe(21);
    expect(f.count!.component.options.map((o) => o.value)).toEqual(["5", "10", "15", "20"]);
    expect(picked(f.count!)).toEqual(["10"]);
    expect(f.seconds!.component.type).toBe(21);
    expect(f.seconds!.component.options.map((o) => o.label)).toEqual(["Snel · 10 s", "Normaal · 20 s", "Rustig · 30 s", "Heel rustig · 60 s"]);
    expect(picked(f.seconds!)).toEqual([String(DISCORD_DEFAULT_SECONDS)]);
    expect(picked(f.seconds!)).toEqual(["30"]);
    // In a call with speech on, the clock starts after the reading.
    expect(f.seconds!.description).toBe(copy("nl").form.tempoRead);
    expect(f.difficulty!.component.options.map((o) => o.value)).toEqual(["easy", "mixed", "hard"]);
    expect(picked(f.difficulty!)).toEqual(["mixed"]);
    expect(f.extras!.component.type).toBe(22);
    expect(f.extras!.component.options.map((o) => o.value)).toEqual(["speak", "lastDouble", "showScoreboard"]);
    expect(picked(f.extras!)).toEqual(["speak", "showScoreboard"]);
    for (const c of j.components) {
      expect(c.label.length).toBeLessThanOrEqual(45);
      expect((c.description ?? "").length).toBeLessThanOrEqual(100);
      for (const o of c.component.options) expect(o.label.length).toBeLessThanOrEqual(100);
    }
  });

  test("a lesson or reader from the command shows as text; no call, no read-aloud option", () => {
    const lesson = json({ lesson: "bf-l1", speech: false, readers, loc: "nl" });
    expect(lesson.custom_id).toBe("wr:battle:form:l:bf-l1");
    expect(lesson.components).toHaveLength(5);
    expect(lesson.components[0]!.type).toBe(10);
    expect(lesson.components[0]!.content).toContain("1.1A · Bedrijfskunde");
    const f = fields(lesson);
    expect(f.source).toBeUndefined();
    expect(f.extras!.component.options.map((o) => o.value)).toEqual(["lastDouble", "showScoreboard"]);
    expect(picked(f.extras!)).toEqual(["showScoreboard"]);
    expect(f.seconds!.description).not.toBe(copy("nl").form.tempoRead);

    const reader = json({ reader: "r3", speech: false, readers, loc: "en" });
    expect(reader.custom_id).toBe("wr:battle:form:r:r3");
    expect(reader.components[0]!.type).toBe(10);
    expect(reader.components[0]!.content).toContain("Reader 3");
    expect(fields(reader).seconds!.component.options.map((o) => o.label)).toEqual(["Fast · 10 s", "Normal · 20 s", "Calm · 30 s", "Very calm · 60 s"]);
  });

  test("Nog een battle prefills the last settings", () => {
    const last: BattleSetup = { source: { reader: "r2" }, count: 15, seconds: 60, difficulty: "hard", speak: false, lastDouble: true, showScoreboard: false };
    const f = fields(json({ last, speech: true, readers, loc: "nl" }));
    expect(picked(f.source!)).toEqual(["r2"]);
    expect(picked(f.count!)).toEqual(["15"]);
    expect(picked(f.seconds!)).toEqual(["60"]);
    expect(picked(f.difficulty!)).toEqual(["hard"]);
    expect(picked(f.extras!)).toEqual(["lastDouble"]);
    // A lesson battle again: the lesson stays, as text.
    const again = json({ last: { ...last, source: { lesson: "bf-l1" } }, speech: true, readers, loc: "nl" });
    expect(again.custom_id).toBe("wr:battle:form:l:bf-l1");
    expect(again.components[0]!.type).toBe(10);
  });

  test("Nog een battle keeps a reader that is not among the first 24", () => {
    const last: BattleSetup = { source: { reader: "r27" }, count: 10, seconds: 30, difficulty: "mixed", speak: true, lastDouble: false, showScoreboard: true };
    const source = fields(json({ last, speech: false, readers, loc: "nl" })).source!;
    expect(picked(source)).toEqual(["r27"]);
    // Still at most 25 options: "all" and 24 readers.
    expect(source.component.options).toHaveLength(25);
    expect(source.component.options.map((o) => o.value).slice(0, 2)).toEqual(["all", "r0"]);
    // A reader among the first 24 changes nothing.
    const near = fields(json({ last: { ...last, source: { reader: "r3" } }, speech: false, readers, loc: "nl" })).source!;
    expect(near.component.options.map((o) => o.value)).toEqual(["all", ...readers.slice(0, 24).map((r) => r.id)]);
    expect(picked(near)).toEqual(["r3"]);
  });

  test("a battle started without the form becomes a setup: its subject and settings", () => {
    const settings = { difficulty: "hard" as const, points: "lastDouble" as const, showScoreboard: false };
    const of = (lessons: { id: string; readerId: string }[], count = 10) => setupOf({ lessons, count, seconds: 20, settings, speak: true });
    expect(of([{ id: "l1", readerId: "r1" }])).toEqual({ source: { lesson: "l1" }, count: 10, seconds: 20, difficulty: "hard", speak: true, lastDouble: true, showScoreboard: false });
    expect(of([{ id: "l1", readerId: "r1" }, { id: "l2", readerId: "r1" }]).source).toEqual({ reader: "r1" });
    expect(of([{ id: "l1", readerId: "r1" }, { id: "l2", readerId: "r2" }]).source).toBe("all");
    expect(of([]).source).toBe("all");
    // Any count from the site becomes the nearest one the form offers.
    expect([5, 7, 8, 12, 13, 17, 18, 20].map((n) => of([], n).count)).toEqual([5, 5, 10, 10, 15, 15, 20, 20]);
    expect(setupOf({ lessons: [], count: 10, seconds: 30, settings: { difficulty: "mixed", points: "allDouble", showScoreboard: true }, speak: false })).toMatchObject({ lastDouble: false, speak: false, showScoreboard: true });
  });

  test("the submitted form reads back as a setup; a missing or odd field falls back", () => {
    // Like discord.js: asking for a field that wasn't submitted throws.
    const submitted = (v: Record<string, string | string[]>) => {
      const get = (id: string) => {
        if (!(id in v)) throw new Error(`field ${id} not found`);
        return v[id] as never;
      };
      return { getRadioGroup: get, getCheckboxGroup: get, getStringSelectValues: get };
    };
    expect(readSetup(["all"], submitted({ source: ["r2"], count: "15", seconds: "60", difficulty: "hard", extras: ["speak", "lastDouble"] }))).toEqual({
      source: { reader: "r2" },
      count: 15,
      seconds: 60,
      difficulty: "hard",
      speak: true,
      lastDouble: true,
      showScoreboard: false,
    });
    expect(readSetup(["all"], submitted({ source: ["all"], count: "10", seconds: "30", difficulty: "mixed", extras: [] })).source).toBe("all");
    // The subject comes from the form's id; nothing ticked may leave the group out; odd values fall back to the defaults.
    expect(readSetup(["l", "bf-l1"], submitted({ count: "7", seconds: "45", difficulty: "brutal" }))).toEqual({
      source: { lesson: "bf-l1" },
      count: 10,
      seconds: DISCORD_DEFAULT_SECONDS,
      difficulty: "mixed",
      speak: false,
      lastDouble: false,
      showScoreboard: false,
    });
    expect(readSetup(["r", "r3"], submitted({ count: "5", seconds: "10", difficulty: "easy", extras: ["showScoreboard"] })).source).toEqual({ reader: "r3" });
  });
});

// ---------- a battle that can't start ----------

/** A modal submit or command after which the bot defers publicly; records what it does next. */
function deferredClick(extra: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const sent: { content?: string; flags?: number }[] = [];
  const i = {
    channelId: "c-fail",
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
    async reply(b: never) {
      calls.push("reply");
      sent.push(b);
    },
    ...extra,
  };
  return { i, calls, sent };
}

test("a battle that can't start says so privately: the public reply is removed", async () => {
  const { onBattleModal } = await import("../server/discord/handlers/battle");
  const f = deferredClick({ member: { voice: { channelId: null } }, fields: { getRadioGroup: () => null, getCheckboxGroup: () => [], getStringSelectValues: () => [] } });
  const ctx = { me: { discordId: "9100", userId: null, name: "Host", isAdmin: false, locale: null, participant: { id: "discord:9100", name: "Host", guest: true } }, loc: "nl", c: copy("nl"), guildId: "g-fail", guildLoc: "nl" };
  // bf-l1 has no questions, so the room can't be made.
  await onBattleModal(f.i as never, ctx as never, ["form", "l", "bf-l1"]);
  expect(f.calls).toEqual(["deferReply", "deleteReply", "followUp"]);
  expect(f.sent.at(-1)!.flags! & 64).toBe(64);
  expect(f.sent.at(-1)!.content).toContain(copy("nl").battle.notEnough);
});

// ---------- the "Jouw spel" panel ----------

describe("Jouw spel panel", () => {
  /** A stand-in for a button click: records what the bot does with it. */
  const click = (opts: { failEdits?: boolean } = {}) => {
    const calls: string[] = [];
    const sent: { flags?: number; components?: { toJSON(): unknown }[] }[] = [];
    const i = {
      async reply(p: never) {
        calls.push("reply");
        sent.push(p);
      },
      async deferUpdate() {
        calls.push("deferUpdate");
      },
      async editReply(p: never) {
        calls.push("editReply");
        if (opts.failEdits) throw Object.assign(new Error("Unknown Message"), { code: 10008 });
        sent.push(p);
        return {};
      },
    };
    const text = () => JSON.stringify(sent.at(-1)?.components?.map((c) => c.toJSON()));
    return { i, calls, sent, text };
  };
  const body = (s: string) => () => ({ blocks: [s] });

  test("the Jouw spel panel is one message per player", async () => {
    let now = 1_000_000;
    const panels = new GamePanels(() => now);
    // First click: the panel, as a private reply.
    const first = click();
    await panels.click("p1", first.i as never, body("Astronomie vastgelegd"));
    expect(first.calls).toEqual(["reply"]);
    expect(first.sent[0]!.flags! & (1 << 6)).toBeTruthy();
    expect(first.text()).toContain("Astronomie vastgelegd");
    // Second click: only acknowledged; the first click's panel is edited.
    const second = click();
    await panels.click("p1", second.i as never, body("Economie vastgelegd"));
    expect(second.calls).toEqual(["deferUpdate"]);
    expect(first.calls).toEqual(["reply", "editReply"]);
    expect(first.text()).toContain("Economie vastgelegd");
    // Someone else gets their own panel.
    const other = click();
    await panels.click("p2", other.i as never, body("other"));
    expect(other.calls).toEqual(["reply"]);
    // The reveal edits each panel through its first click.
    await panels.update("p1", body("Goed! +850 punten"));
    expect(first.calls).toEqual(["reply", "editReply", "editReply"]);
    expect(first.text()).toContain("Goed! +850 punten");
    await panels.update("nobody", body("x")); // no panel: nothing happens

    // 15 minutes later the first click's token is (nearly) dead: updates leave it alone…
    now += 15 * 60_000;
    await panels.update("p1", body("late"));
    expect(first.calls).toHaveLength(3);
    // …and the next click makes a new panel, which later clicks then edit.
    const third = click();
    await panels.click("p1", third.i as never, body("fresh"));
    expect(third.calls).toEqual(["reply"]);
    expect(first.calls).toHaveLength(3);
    const fourth = click();
    await panels.click("p1", fourth.i as never, body("again"));
    expect(fourth.calls).toEqual(["deferUpdate"]);
    expect(third.calls).toEqual(["reply", "editReply"]);
  });

  test("a panel that can't be edited is dropped quietly and logged once", async () => {
    const errors: unknown[] = [];
    const panels = new GamePanels(() => 0, (err) => errors.push(err));
    const gone = click({ failEdits: true });
    await panels.click("p1", gone.i as never, body("one"));
    await panels.update("p1", body("two")); // dismissed panel: the edit fails
    await panels.update("p1", body("three")); // dropped: not tried again
    expect(gone.calls).toEqual(["reply", "editReply"]);
    const p2 = click({ failEdits: true });
    await panels.click("p2", p2.i as never, body("one"));
    await panels.update("p2", body("two"));
    expect(errors).toHaveLength(1);
    // The next click makes a new panel.
    const next = click();
    await panels.click("p1", next.i as never, body("new"));
    expect(next.calls).toEqual(["reply"]);
  });
});

// ---------- a whole game ----------

/** Runs tests/fixtures/discord-battle-game-check.ts once (20 players, a six-option question); its tests share the result. */
let game: Promise<Record<string, any>> | null = null;
function playGame() {
  game ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), "wr-discord-game-"));
    try {
      const proc = Bun.spawn(["bun", join(import.meta.dir, "fixtures/discord-battle-game-check.ts")], {
        env: { ...process.env, DATABASE_PATH: join(dir, "app.db"), UPLOAD_DIR: join(dir, "uploads"), NODE_ENV: "test", BATTLE_COUNTDOWN_MS: "1500" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const out = await new Response(proc.stdout).text();
      const code = await proc.exited;
      if (code !== 0) throw new Error(`game fixture failed (${code}): ${await new Response(proc.stderr).text()}`);
      return JSON.parse(out.trim().split("\n").pop()!);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
  return game;
}

test("lobby, question, reveal and podium payloads stay within Discord's limits", async () => {
  const r = await playGame();
  expect(r.errors).toEqual([]);
  for (const kind of ["lobby", "countdown", "question", "reveal", "ended", "panel", "rank"]) {
    expect(r.limits[kind], kind).toBeDefined();
    expect(r.limits[kind].components, kind).toBeLessThanOrEqual(40);
    expect(r.limits[kind].chars, kind).toBeLessThanOrEqual(4000);
  }
  // Picture first (with alt text), at most one small line; every board but the stopped one has a picture.
  expect(r.shape).toEqual({ pictureFirst: true, altOk: true, maxSubtext: 1 });
  // Six options: six shape buttons (two rows), true/false two; Stop on every live board.
  expect(r.answerButtons).toEqual([2, 4, 6]);
  expect(r.stopOnLiveBoards).toBe(true);
}, 60_000);

test("a reveal records mistakes for the review", async () => {
  const r = await playGame();
  expect(r.mistakes).toEqual({ wrong: 1, right: 0, afterGame: 2 });
}, 60_000);

test("players get one panel each through the whole battle", async () => {
  const r = await playGame();
  // Host: the first answer replies, the second only acknowledges; the panel is edited at each reveal and at the end.
  expect(r.panel.firstClick[0]).toBe("reply");
  expect(r.panel.secondClick).toEqual(["deferUpdate"]);
  expect(r.panel.firstClick.filter((c: string) => c === "reply")).toHaveLength(1);
  expect(r.panel.firstClick.filter((c: string) => c === "editReply").length).toBeGreaterThanOrEqual(3);
  expect(r.panel.revealText).toContain("+");
  expect(r.panel.endHasReview).toBe(true);
  // A player's mistakes are a click away on the podium, and so is another battle.
  expect(r.endButtons).toEqual({ review: true, again: true });
}, 60_000);

test("text-only edits keep the picture; the lobby picture is redrawn at most every 3 s", async () => {
  const r = await playGame();
  expect(r.keep.textOnlyLobby).toBe(true);
  expect(r.keep.textOnlyQuestion).toBe(true);
  expect(r.keep.lobbyRedrawGapMs).toBeGreaterThanOrEqual(2_500);
}, 60_000);

test("Nog een battle opens the form with the last settings, for anyone", async () => {
  const r = await playGame();
  expect(r.again).toEqual({ form: "wr:battle:form:l:l", seconds: ["10"], extras: ["lastDouble", "showScoreboard"] });
  expect(r.rankList).toEqual({ crownFirst: true, players: 20 });
}, 60_000);
