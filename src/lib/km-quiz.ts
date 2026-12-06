/**
 * The KM quiz's state (`/km/oefenen`): which question is up, the marked option, the
 * practice-mode reveal and this round's answers. Pure (no React or i18n), so it can be tested.
 *
 * Options are shown in a shuffled order per question: `perms[i][k]` is the stored option
 * index behind display position `k` (A–D) of question `i`. The stored index is what the
 * server checks and what the answers keep.
 */

import { shuffle, type Rng } from "@shared/rng";
import type { Activity, KmCell } from "@shared/km";
import type { KmMode } from "@/lib/km";

/** One question of a round, as `POST /km/practice` returns it. */
export interface KmQuizQuestion {
  id: string;
  prompt: string;
  /** The 4 options in stored order. */
  options: string[];
  readerId: string;
  activity: Activity | null;
  lessonCode: string;
  pages: [number, number];
}

export interface KmAnswer {
  id: string;
  /** Stored option index the student picked. */
  chosen: number;
  correct: boolean;
  /** Stored index of the right option. */
  correctIndex: number;
  explanation: string;
}

export interface KmQuizState {
  /** `exit`: stopped before answering anything, leave the quiz. */
  phase: "idle" | "question" | "results" | "exit";
  mode: KmMode;
  questions: KmQuizQuestion[];
  perms: number[][];
  index: number;
  /** Display position (0–3) marked on the current question. */
  picked: number | null;
  /** Practice mode: the current question's check, shown as green/red and the feedback sheet. */
  reveal: { correct: boolean; correctIndex: number; explanation: string } | null;
  answers: KmAnswer[];
}

export type KmQuizAction =
  | { type: "start"; questions: KmQuizQuestion[]; mode: KmMode; perms: number[][] }
  | { type: "choose"; k: number }
  | { type: "checked"; correct: boolean; correctIndex: number; explanation: string }
  | { type: "next" }
  | { type: "stop" };

export function initKmQuiz(): KmQuizState {
  return { phase: "idle", mode: "practice", questions: [], perms: [], index: 0, picked: null, reveal: null, answers: [] };
}

/** One shuffled order of the 4 options per question. */
export function makePerms(n: number, rng: Rng = Math.random): number[][] {
  return Array.from({ length: n }, () => shuffle(rng, [0, 1, 2, 3]));
}

/** The current question was checked (its answer is recorded). */
const isAnswered = (s: KmQuizState) => s.answers.length > s.index;

export function kmQuizReducer(s: KmQuizState, a: KmQuizAction): KmQuizState {
  if (a.type === "start") {
    return { ...initKmQuiz(), phase: "question", mode: a.mode, questions: a.questions, perms: a.perms };
  }
  if (s.phase !== "question") return s;
  switch (a.type) {
    case "choose":
      // Practice mode locks the choice once it is checked; test mode may re-mark until "Volgende".
      if (a.k < 0 || a.k > 3 || isAnswered(s)) return s;
      return { ...s, picked: a.k };
    case "checked": {
      if (s.picked == null || isAnswered(s)) return s;
      const q = s.questions[s.index]!;
      const answer: KmAnswer = {
        id: q.id,
        chosen: s.perms[s.index]![s.picked]!,
        correct: a.correct,
        correctIndex: a.correctIndex,
        explanation: a.explanation,
      };
      const reveal = s.mode === "practice" ? { correct: a.correct, correctIndex: a.correctIndex, explanation: a.explanation } : null;
      return { ...s, answers: [...s.answers, answer], reveal };
    }
    case "next":
      if (!isAnswered(s)) return s;
      if (s.index + 1 >= s.questions.length) return { ...s, phase: "results" };
      return { ...s, index: s.index + 1, picked: null, reveal: null };
    case "stop":
      // A marked but unchecked option doesn't count.
      return { ...s, phase: s.answers.length ? "results" : "exit" };
  }
}

/** "g van n goed (p%)". */
export function roundScore(answers: Pick<KmAnswer, "correct">[]) {
  const answered = answers.length;
  const correct = answers.filter((a) => a.correct).length;
  return { correct, answered, pct: answered ? Math.round((100 * correct) / answered) : 0 };
}

/** This round's table: per reader × activity, the answered questions only. */
export function roundCells(questions: KmQuizQuestion[], answers: Pick<KmAnswer, "id" | "correct">[]): KmCell[] {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const cells = new Map<string, KmCell>();
  for (const a of answers) {
    const q = byId.get(a.id);
    if (!q) continue;
    const key = `${q.readerId}|${q.activity}`;
    const c = cells.get(key) ?? { readerId: q.readerId, activity: q.activity, total: 0, answered: 0, correct: 0 };
    c.total++;
    c.answered++;
    if (a.correct) c.correct++;
    cells.set(key, c);
  }
  return [...cells.values()];
}

/** A–D for a display position. */
export const optionLetter = (k: number) => "ABCD"[k] ?? "";

/** A run of consecutive questions of one reader (a "section" of a practice kennismeting). */
export interface KmSection {
  readerId: string;
  start: number;
  length: number;
}

/** The consecutive same-reader runs of a round's questions. */
export function sectionsOf(questions: Pick<KmQuizQuestion, "readerId">[]): KmSection[] {
  const out: KmSection[] = [];
  questions.forEach((q, i) => {
    const last = out[out.length - 1];
    if (last && last.readerId === q.readerId) last.length++;
    else out.push({ readerId: q.readerId, start: i, length: 1 });
  });
  return out;
}

/** The section holding question `index`, with its 0-based number. */
export function sectionAt(sections: KmSection[], index: number): { section: KmSection; number: number } | null {
  const number = sections.findIndex((s) => index >= s.start && index < s.start + s.length);
  return number < 0 ? null : { section: sections[number]!, number };
}
