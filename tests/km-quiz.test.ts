import { describe, expect, test } from "bun:test";
import { initKmQuiz, kmQuizReducer, makePerms, roundCells, roundScore, sectionAt, sectionsOf, type KmQuizQuestion, type KmQuizState } from "../src/lib/km-quiz";

const q = (id: string, readerId = "r1", activity: KmQuizQuestion["activity"] = "analyseren"): KmQuizQuestion => ({
  id,
  prompt: `Vraag ${id}`,
  options: [`${id}-a`, `${id}-b`, `${id}-c`, `${id}-d`],
  readerId,
  activity,
  lessonCode: "1.1",
  pages: [3, 5],
});

const QS = [q("q1"), q("q2"), q("q3", "r2", "realiseren")];
// Display k -> stored perms[i][k].
const PERMS = [
  [2, 0, 3, 1],
  [1, 3, 0, 2],
  [0, 1, 2, 3],
];

function started(mode: "practice" | "test"): KmQuizState {
  return kmQuizReducer(initKmQuiz(), { type: "start", questions: QS, mode, perms: PERMS });
}

describe("kmQuizReducer", () => {
  test("a permutation maps the display choice to the stored index", () => {
    let s = started("practice");
    s = kmQuizReducer(s, { type: "choose", k: 0 });
    expect(s.picked).toBe(0);
    s = kmQuizReducer(s, { type: "checked", correct: true, correctIndex: 2, explanation: "uitleg" });
    // Display A on the first question is stored option 2.
    expect(s.answers).toEqual([{ id: "q1", chosen: 2, correct: true, correctIndex: 2, explanation: "uitleg" }]);
  });

  test("practice mode reveals right after the check and locks the choice", () => {
    let s = started("practice");
    s = kmQuizReducer(s, { type: "choose", k: 3 });
    s = kmQuizReducer(s, { type: "checked", correct: false, correctIndex: 0, explanation: "" });
    expect(s.reveal).toEqual({ correct: false, correctIndex: 0, explanation: "" });
    // A late key press after the check changes nothing.
    expect(kmQuizReducer(s, { type: "choose", k: 1 }).picked).toBe(3);
    s = kmQuizReducer(s, { type: "next" });
    expect(s.index).toBe(1);
    expect(s.picked).toBeNull();
    expect(s.reveal).toBeNull();
  });

  test("test mode only marks; nothing is revealed before next", () => {
    let s = started("test");
    s = kmQuizReducer(s, { type: "choose", k: 1 });
    s = kmQuizReducer(s, { type: "choose", k: 2 });
    expect(s.picked).toBe(2);
    expect(s.reveal).toBeNull();
    expect(s.answers).toEqual([]);
    // "Volgende": the silent check is recorded, still no reveal, then it moves on.
    s = kmQuizReducer(s, { type: "checked", correct: false, correctIndex: 1, explanation: "x" });
    expect(s.reveal).toBeNull();
    expect(s.answers[0]?.chosen).toBe(3);
    s = kmQuizReducer(s, { type: "next" });
    expect(s.index).toBe(1);
    expect(s.picked).toBeNull();
  });

  test("next does nothing before the current question is answered", () => {
    let s = started("test");
    s = kmQuizReducer(s, { type: "choose", k: 0 });
    expect(kmQuizReducer(s, { type: "next" })).toBe(s);
  });

  test("next after the last answered question goes to results", () => {
    let s = started("practice");
    for (let i = 0; i < QS.length; i++) {
      s = kmQuizReducer(s, { type: "choose", k: 0 });
      s = kmQuizReducer(s, { type: "checked", correct: i !== 1, correctIndex: PERMS[i]![0]!, explanation: "" });
      s = kmQuizReducer(s, { type: "next" });
    }
    expect(s.phase).toBe("results");
    expect(s.answers).toHaveLength(3);
  });

  test("stop with 0 answers exits, with at least 1 shows results", () => {
    let s = started("test");
    // A marked but unchecked answer doesn't count.
    s = kmQuizReducer(s, { type: "choose", k: 0 });
    expect(kmQuizReducer(s, { type: "stop" }).phase).toBe("exit");

    s = kmQuizReducer(s, { type: "checked", correct: true, correctIndex: 2, explanation: "" });
    s = kmQuizReducer(s, { type: "next" });
    s = kmQuizReducer(s, { type: "choose", k: 1 });
    const stopped = kmQuizReducer(s, { type: "stop" });
    expect(stopped.phase).toBe("results");
    expect(stopped.answers).toHaveLength(1);
  });

  test("wrong answers keep the chosen stored index for 'Jij:'", () => {
    let s = started("practice");
    s = kmQuizReducer(s, { type: "choose", k: 1 }); // stored 0
    s = kmQuizReducer(s, { type: "checked", correct: false, correctIndex: 2, explanation: "want" });
    const a = s.answers[0]!;
    expect(a.correct).toBe(false);
    expect(QS[0]!.options[a.chosen]).toBe("q1-a");
    expect(QS[0]!.options[a.correctIndex]).toBe("q1-c");
  });

  test("a second check of the same question is ignored", () => {
    let s = started("practice");
    s = kmQuizReducer(s, { type: "choose", k: 0 });
    s = kmQuizReducer(s, { type: "checked", correct: true, correctIndex: 2, explanation: "" });
    expect(kmQuizReducer(s, { type: "checked", correct: false, correctIndex: 1, explanation: "" })).toBe(s);
  });
});

describe("makePerms", () => {
  test("one permutation of 0..3 per question", () => {
    const perms = makePerms(5);
    expect(perms).toHaveLength(5);
    for (const p of perms) expect([...p].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe("round results", () => {
  const answers = [
    { id: "q1", chosen: 2, correct: true, correctIndex: 2, explanation: "" },
    { id: "q2", chosen: 0, correct: false, correctIndex: 1, explanation: "" },
    { id: "q3", chosen: 3, correct: true, correctIndex: 3, explanation: "" },
  ];

  test("score: g of n correct, rounded percent", () => {
    expect(roundScore(answers)).toEqual({ correct: 2, answered: 3, pct: 67 });
    expect(roundScore([])).toEqual({ correct: 0, answered: 0, pct: 0 });
  });

  test("cells count only this round's answered questions", () => {
    // Stopped after two answers: only those count.
    expect(roundCells(QS, answers.slice(0, 2))).toEqual([{ readerId: "r1", activity: "analyseren", total: 2, answered: 2, correct: 1 }]);
    expect(roundCells(QS, answers)).toEqual([
      { readerId: "r1", activity: "analyseren", total: 2, answered: 2, correct: 1 },
      { readerId: "r2", activity: "realiseren", total: 1, answered: 1, correct: 1 },
    ]);
  });
});

describe("sections", () => {
  const qs = [q("a", "r2"), q("b", "r2"), q("c", "r1"), q("d", "r3"), q("e", "r3")];
  test("sectionsOf groups consecutive questions of one reader", () => {
    expect(sectionsOf(qs)).toEqual([
      { readerId: "r2", start: 0, length: 2 },
      { readerId: "r1", start: 2, length: 1 },
      { readerId: "r3", start: 3, length: 2 },
    ]);
    expect(sectionsOf([])).toEqual([]);
  });
  test("a reader that comes back later is a separate section", () => {
    expect(sectionsOf([q("a", "r1"), q("b", "r2"), q("c", "r1")]).map((s) => s.readerId)).toEqual(["r1", "r2", "r1"]);
  });
  test("sectionAt finds the section and its number", () => {
    const secs = sectionsOf(qs);
    expect(sectionAt(secs, 0)).toEqual({ section: secs[0]!, number: 0 });
    expect(sectionAt(secs, 1)?.number).toBe(0);
    expect(sectionAt(secs, 2)?.number).toBe(1);
    expect(sectionAt(secs, 4)?.number).toBe(2);
    expect(sectionAt(secs, 5)).toBeNull();
  });
});
