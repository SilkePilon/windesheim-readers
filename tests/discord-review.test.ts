import { describe, expect, test } from "bun:test";
import { createBattleReviews, MistakeDeck, reviews, quizMistakes, reviewBlocks, type BattleQuestionView, type Mistake } from "../server/discord/review";
import type { QuizSession } from "../server/discord/handlers/quiz";

const mc: BattleQuestionView = {
  prompt: "Welk vak?",
  type: "mc",
  options: ["Psychologie", "Sociologie", "Astronomie", "Economie"],
  answer: 2,
  explanation: "Sterren.",
};

function setup() {
  let t = 1_000_000;
  const store = createBattleReviews(() => t);
  return { store, advance: (min: number) => (t += min * 60_000) };
}

describe("battle reviews", () => {
  test("battle reveal keeps only wrong or missing answers per player", () => {
    const { store } = setup();
    store.reveal("ABC", "1.1A Bedrijfskunde", mc, { p1: { answer: 2, correct: true }, p2: { answer: 0, correct: false } }, ["p1", "p2"]);
    store.end("ABC");
    const r2 = store.get("ABC", "p2")!;
    expect(r2.title).toBe("1.1A Bedrijfskunde");
    expect(r2.played).toBe(true);
    expect(r2.items[0]).toEqual({
      prompt: "Welk vak?",
      given: "Psychologie",
      givenShape: "triangle",
      right: "Astronomie",
      rightShape: "circle",
      explanation: "Sterren.",
    });
    const r1 = store.get("ABC", "p1")!;
    expect(r1.items).toEqual([]);
    expect(r1.played).toBe(true);
    expect(store.get("ABC", "nobody")!.played).toBe(false);
    expect(store.get("NOPE", "p1")).toBeNull();
  });

  test("a player who did not answer gets given: null", () => {
    const { store } = setup();
    store.reveal("ABC", "T", mc, { p1: null }, ["p1"]);
    const m = store.get("ABC", "p1")!.items[0]!;
    expect(m.given).toBeNull();
    expect(m.givenShape).toBeNull();
    expect(m.right).toBe("Astronomie");
  });

  test("true/false mistakes keep the value and show it in the viewer's language", () => {
    const { store } = setup();
    const tf: BattleQuestionView = { prompt: "Zon is een ster", type: "tf", answer: true, explanation: "" };
    store.reveal("ABC", "T", tf, { p1: { answer: false, correct: false } }, ["p1"]);
    const m = store.get("ABC", "p1")!.items[0]!;
    expect(m).toEqual({ prompt: "Zon is een ster", right: true, rightShape: "diamond", given: false, givenShape: "triangle", explanation: null });
    const f = { heading: (t: string) => t, you: "You", right: "Right", noAnswer: "-", shape: () => "" };
    const en = reviewBlocks("T", [m], { ...f, true: "True", false: "False" })[1]!;
    expect(en).toContain("You: False");
    expect(en).toContain("Right: True");
    expect(en).not.toContain("Waar");
    const nl = reviewBlocks("T", [m], { ...f, true: "Waar", false: "Niet waar" })[1]!;
    expect(nl).toContain("You: Niet waar");
    expect(nl).toContain("Right: Waar");
  });

  test("battle reviews expire 30 minutes after the end", () => {
    const { store, advance } = setup();
    store.reveal("ABC", "T", mc, { p1: null }, ["p1"]);
    advance(120); // still running: never expires before end
    expect(store.get("ABC", "p1")).not.toBeNull();
    store.end("ABC");
    advance(29);
    expect(store.get("ABC", "p1")).not.toBeNull();
    advance(2);
    expect(store.get("ABC", "p1")).toBeNull();
  });
});

describe("battle review extras", () => {
  test("revealing the same question twice lists the mistake once", () => {
    const { store } = setup();
    const q = { ...mc, index: 4 };
    store.reveal("ABC", "T", q, { p1: null }, ["p1"]);
    store.reveal("ABC", "T", q, { p1: null }, ["p1"]);
    store.reveal("ABC", "T", { ...q, index: 5 }, { p1: null }, ["p1"]);
    expect(store.get("ABC", "p1")!.items).toHaveLength(2);
  });

  test("a battle that never ends is dropped when stale", () => {
    const { store, advance } = setup();
    store.reveal("ABC", "T", mc, { p1: null }, ["p1"]);
    advance(5 * 60);
    expect(store.get("ABC", "p1")).not.toBeNull();
    advance(2 * 60);
    expect(store.get("ABC", "p1")).toBeNull();
  });
});

describe("reviews store", () => {
  test("create, get and expire after 30 minutes", () => {
    const id = reviews.create({ ownerDiscordId: "d", title: "T", items: [], createdAt: Date.now() });
    expect(reviews.get(id)!.title).toBe("T");
    const old = reviews.create({ ownerDiscordId: "d", title: "old", items: [], createdAt: Date.now() - 31 * 60_000 });
    expect(reviews.get(old)).toBeNull();
    reviews.delete(id);
    expect(reviews.get(id)).toBeNull();
  });
});

describe("quizMistakes", () => {
  const q = (prompt: string, data: unknown) => ({ id: prompt, lessonId: "l", type: (data as { type: string }).type, prompt, data, difficulty: 2, activity: null });
  const session = (questions: unknown[], results: (boolean | null)[], answers: string[]) =>
    ({ createdAt: 0, discordId: "d", lesson: {}, shown: new Map(), index: 0, questions, results, answers }) as unknown as QuizSession;

  test("tf mistakes, unanswered answers and custom labels", () => {
    const s = session([q("t?", { type: "tf", answer: true, explanation: "" }), q("m?", { type: "mc", options: ["a", "b"], answer: 0, explanation: "" }), q("skip", { type: "tf", answer: true, explanation: "" })], [false, false, null], ["Niet waar"]);
    const nl = quizMistakes(s);
    expect(nl).toHaveLength(2);
    expect(nl[0]).toMatchObject({ given: "Niet waar", givenShape: "triangle", right: "Waar", rightShape: "diamond" });
    expect(nl[1]).toMatchObject({ given: null, givenShape: null, right: "a" });
    const en = quizMistakes(s, { true: "True", false: "False" });
    expect(en[0]).toMatchObject({ given: "False", right: "True" });
  });

  test("quizMistakes lists the wrong answers of a session", () => {
    const q = (prompt: string, data: unknown) => ({ id: prompt, lessonId: "l", type: (data as { type: string }).type, prompt, data, difficulty: 2, activity: null });
    const s = {
      createdAt: 0,
      discordId: "d",
      lesson: {},
      shown: new Map(),
      index: 3,
      questions: [
        q("mc?", { type: "mc", options: ["a", "b", "c"], answer: 1, explanation: "uitleg" }),
        q("fill?", { type: "fill", answers: ["Amsterdam", "A'dam"], explanation: "" }),
        q("order?", { type: "order", items: ["x", "y", "z"], explanation: "o" }),
        q("fine?", { type: "mc", options: ["a", "b"], answer: 0, explanation: "" }),
      ],
      results: [false, false, false, true],
      answers: ["A. a", "Rotterdam", "1. z · 2. x · 3. y", "A. a"],
    } as unknown as QuizSession;
    const m = quizMistakes(s);
    expect(m).toHaveLength(3);
    expect(m[0]).toEqual({ prompt: "mc?", given: "a", givenShape: "triangle", right: "b", rightShape: "diamond", explanation: "uitleg" });
    expect(m[1]).toMatchObject({ given: "Rotterdam", right: "Amsterdam", givenShape: null, rightShape: null, explanation: null });
    expect(m[2]).toMatchObject({ given: "z → x → y", right: "x → y → z", explanation: "o" });
  });
});

describe("MistakeDeck", () => {
  const items = (n: number): Mistake[] => Array.from({ length: n }, (_, i) => ({ prompt: `p${i}`, given: null, givenShape: null, right: `r${i}`, rightShape: null, explanation: null }));

  test('MistakeDeck: "nog niet" moves a card to the back, done when all known', () => {
    const d = new MistakeDeck(items(3));
    expect(d.total).toBe(3);
    expect(d.current()!.prompt).toBe("p0");
    d.notYet();
    expect(d.current()!.prompt).toBe("p1");
    d.know();
    d.know();
    expect(d.known).toBe(2);
    expect(d.current()!.prompt).toBe("p0");
    expect(d.pass).toBe(2);
    expect(d.done).toBe(false);
    d.know();
    expect(d.done).toBe(true);
    expect(d.current()).toBeNull();
    expect(d.known).toBe(3);
  });

  test("MistakeDeck: stops after three passes", () => {
    const d = new MistakeDeck(items(2));
    for (let i = 0; i < 5; i++) {
      expect(d.done).toBe(false);
      d.notYet();
    }
    expect(d.done).toBe(false);
    d.notYet();
    expect(d.done).toBe(true);
    expect(d.known).toBe(0);
    expect(d.current()).toBeNull();
  });

  test("an empty deck is done", () => {
    expect(new MistakeDeck([]).done).toBe(true);
  });
});

describe("reviewBlocks", () => {
  const f = { heading: (t: string) => `## Je fouten · ${t}`, you: "Jij", right: "Goed", noAnswer: "geen antwoord", shape: (s: string | null) => (s ? `[${s}]` : ""), true: "Waar", false: "Niet waar" };

  test("reviewBlocks caps at 10 items and 3500 characters, clips prompts to 300 and explanations to 280", () => {
    const many: Mistake[] = Array.from({ length: 15 }, (_, i) => ({ prompt: `Vraag ${i} ${"y".repeat(400)}`, given: "fout", givenShape: "triangle", right: "goed", rightShape: "circle", explanation: "x".repeat(1000) }));
    const blocks = reviewBlocks("T", many, f);
    expect(blocks[0]).toBe("## Je fouten · T");
    // Every item is 629 characters (prompt, both answers, explanation): five fit, a sixth would pass 3500.
    expect(blocks.slice(1).map((b) => b.length)).toEqual([629, 629, 629, 629, 629]);
    const text = blocks.join("\n\n");
    expect(text.length).toBe(16 + 5 * (2 + 629));
    expect(text.length + 2 + 629).toBeGreaterThan(3500);
    expect(blocks[5]!.split("\n")[0]).toBe(`**Vraag 4 ${"y".repeat(291)}…**`);
    expect(blocks[1]!).toContain("Jij: [triangle] fout");
    expect(blocks[1]!).toContain("Goed: [circle] goed");
    const sub = blocks[1]!.split("\n").find((l) => l.startsWith("-# "))!;
    expect(sub).toBe(`-# ${"x".repeat(279)}…`);
    // Short items: the 10-item cap comes first.
    const short = reviewBlocks("T", many.map((m) => ({ ...m, prompt: "q", explanation: null })), f);
    expect(short).toHaveLength(1 + 10);
    expect(short.join("\n\n").length).toBeLessThan(3500);
    const few = reviewBlocks("T", many.slice(0, 2), f);
    expect(few).toHaveLength(3);
  });

  test("a missing answer shows noAnswer", () => {
    const b = reviewBlocks("T", [{ prompt: "q", given: null, givenShape: null, right: "r", rightShape: null, explanation: null }], f);
    expect(b[1]!).toContain("Jij: geen antwoord");
    expect(b[1]!).not.toContain("-#");
  });
});
