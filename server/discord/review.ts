// "Review your mistakes": what a player got wrong in a battle or quiz, kept in memory only
// (never written to question_result) and shown as text plus a Leitner mini-round.
import type { QuizSession } from "./handlers/quiz";
import { SessionStore } from "./context";
import { shapeOf, shapesFor, type ShapeName } from "./shapes";

/**
 * One wrong (or missing) answer. True/false answers of a battle are kept as true/false and
 * named in the viewer's language when shown (`answerLabel`).
 */
export interface Mistake {
  prompt: string;
  given: string | boolean | null;
  givenShape: ShapeName | null;
  right: string | boolean;
  rightShape: ShapeName | null;
  explanation: string | null;
}

type TfLabels = { true: string; false: string };

/** A mistake's answer as text: true/false in the viewer's language. */
export const answerLabel = (a: string | boolean, labels: TfLabels) => (typeof a === "boolean" ? (a ? labels.true : labels.false) : a);

/** The question the battle board holds for the current question. `answer` is the option index (mc) or true = Waar (tf). */
export interface BattleQuestionView {
  /** Question index in the battle; makes a replayed reveal idempotent. */
  index?: number;
  prompt: string;
  type: string;
  options?: string[];
  answer: unknown;
  explanation?: string | null;
}

const TRUE_LABEL = "Waar";
const FALSE_LABEL = "Niet waar";
const REVIEW_MS = 30 * 60_000;
/** A battle that never reports its end is dropped after this long without a reveal. */
const STALE_MS = 6 * 60 * 60_000;

function optionOf(view: BattleQuestionView, value: unknown): { text: string | boolean; shape: ShapeName | null } | null {
  if (view.type === "tf") {
    if (typeof value !== "boolean") return null;
    return { text: value, shape: shapesFor("tf", 2)[value ? 0 : 1]! };
  }
  const options = view.options ?? [];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= options.length) return null;
  // The shape it had on screen: a question with more than six options shows the right one in place of the sixth.
  return { text: options[value]!, shape: shapeOf(options, Number(view.answer), value) };
}

interface BattleEntry {
  title: string;
  played: Set<string>;
  mistakes: Map<string, Map<string, Mistake>>;
  touched: number;
  endedAt: number | null;
}

export function createBattleReviews(now: () => number = Date.now) {
  const battles = new Map<string, BattleEntry>();

  function sweep() {
    const t = now();
    for (const [code, b] of battles) {
      if (b.endedAt != null ? t - b.endedAt > REVIEW_MS : t - b.touched > STALE_MS) battles.delete(code);
    }
  }

  return {
    reveal(code: string, title: string, question: BattleQuestionView, results: Record<string, { answer: unknown; correct: boolean } | null>, playerIds: string[]) {
      sweep();
      let b = battles.get(code);
      if (!b) battles.set(code, (b = { title, played: new Set(), mistakes: new Map(), touched: now(), endedAt: null }));
      b.title = title;
      b.touched = now();
      const right = optionOf(question, question.answer);
      const key = question.index != null ? `#${question.index}` : `p:${question.prompt}`;
      for (const id of playerIds) {
        b.played.add(id);
        const r = results[id] ?? null;
        if (r?.correct) continue;
        const given = r ? optionOf(question, r.answer) : null;
        const list = b.mistakes.get(id) ?? new Map<string, Mistake>();
        list.set(key, {
          prompt: question.prompt,
          given: given?.text ?? (r ? String(r.answer) : null),
          givenShape: given?.shape ?? null,
          right: right?.text ?? String(question.answer),
          rightShape: right?.shape ?? null,
          explanation: question.explanation?.trim() || null,
        });
        b.mistakes.set(id, list);
      }
    },
    /** Starts the 30-minute lifetime. */
    end(code: string) {
      const b = battles.get(code);
      if (b) b.endedAt = now();
    },
    get(code: string, participantId: string): { title: string; items: Mistake[]; played: boolean } | null {
      sweep();
      const b = battles.get(code);
      if (!b) return null;
      return { title: b.title, items: [...(b.mistakes.get(participantId)?.values() ?? [])], played: b.played.has(participantId) };
    },
  };
}

export const battleReviews = createBattleReviews();

export const reviews = new SessionStore<{ ownerDiscordId: string; title: string; items: Mistake[]; createdAt: number }>(REVIEW_MS);

/** The wrong answers of a finished (or running) quiz session, in question order. */
export function quizMistakes(s: QuizSession, labels: TfLabels = { true: TRUE_LABEL, false: FALSE_LABEL }): Mistake[] {
  const out: Mistake[] = [];
  s.questions.forEach((q, i) => {
    if (s.results[i] !== false) return;
    const d = q.data;
    const given = s.answers[i] ?? null;
    const explanation = "explanation" in d && d.explanation.trim() ? d.explanation.trim() : null;
    if (d.type === "mc") {
      const text = given == null ? null : given.replace(/^[A-Z]\.\s+/, "");
      const idx = text == null ? -1 : d.options.indexOf(text);
      out.push({
        prompt: q.prompt,
        given: text,
        givenShape: idx >= 0 ? shapeOf(d.options, d.answer, idx) : null,
        right: d.options[d.answer] ?? "",
        rightShape: shapeOf(d.options, d.answer, d.answer),
        explanation,
      });
    } else if (d.type === "tf") {
      // A wrong true/false answer is always the opposite of the right one.
      const shapes = shapesFor("tf", 2);
      out.push({
        prompt: q.prompt,
        given: given == null ? null : d.answer ? labels.false : labels.true,
        givenShape: given == null ? null : shapes[d.answer ? 1 : 0]!,
        right: d.answer ? labels.true : labels.false,
        rightShape: shapes[d.answer ? 0 : 1]!,
        explanation,
      });
    } else if (d.type === "fill") {
      out.push({ prompt: q.prompt, given, givenShape: null, right: d.answers[0] ?? "", rightShape: null, explanation });
    } else if (d.type === "order") {
      // The session stores the order as "1. x · 2. y"; show it as "x → y".
      const order = given == null ? null : given.split(" · ").map((x) => x.replace(/^\d+\.\s+/, "")).join(" → ");
      out.push({ prompt: q.prompt, given: order, givenShape: null, right: d.items.join(" → "), rightShape: null, explanation });
    }
  });
  return out;
}

const MAX_PASSES = 3;

/** Leitner mini-round: "nog niet" sends a card to the back; ends when all are known or after three passes. */
export class MistakeDeck {
  private queue: Mistake[];
  private left: number;
  /** 1-based; moves on once every card present at the start of a pass has been answered. */
  private _pass = 1;
  private _known = 0;
  readonly total: number;
  constructor(items: Mistake[]) {
    this.queue = [...items];
    this.total = items.length;
    this.left = this.queue.length;
  }
  get pass() {
    return Math.min(this._pass, MAX_PASSES);
  }
  get known() {
    return this._known;
  }
  get done() {
    return this.queue.length === 0 || this._pass > MAX_PASSES;
  }
  current(): Mistake | null {
    return this.done ? null : this.queue[0]!;
  }
  know() {
    if (this.done) return;
    this.queue.shift();
    this._known++;
    this.advance();
  }
  notYet() {
    if (this.done) return;
    this.queue.push(this.queue.shift()!);
    this.advance();
  }
  private advance() {
    if (--this.left > 0 || this.queue.length === 0) return;
    this._pass++;
    this.left = this.queue.length;
  }
}

const MAX_ITEMS = 10;
const MAX_CHARS = 3500;
const MAX_EXPLANATION = 280;

function clipText(s: string, n: number) {
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
}

/**
 * Text blocks for the review view: the heading, then one block per mistake (at most 10 and
 * 3500 characters in total, blocks joined by a blank line).
 */
export function reviewBlocks(
  title: string,
  items: Mistake[],
  f: { heading: (title: string) => string; you: string; right: string; noAnswer: string; shape: (s: ShapeName | null) => string } & TfLabels,
): string[] {
  const blocks = [f.heading(title)];
  let total = blocks[0]!.length;
  const part = (label: string, shape: ShapeName | null, text: string) => [`${label}:`, f.shape(shape), clipText(text, 200)].filter(Boolean).join(" ");
  for (const m of items.slice(0, MAX_ITEMS)) {
    const lines = [`**${clipText(m.prompt, 300)}**`, part(f.you, m.givenShape, answerLabel(m.given ?? f.noAnswer, f)), part(f.right, m.rightShape, answerLabel(m.right, f))];
    if (m.explanation) lines.push(`-# ${clipText(m.explanation.replace(/\s+/g, " "), MAX_EXPLANATION)}`);
    const block = lines.join("\n");
    if (total + 2 + block.length > MAX_CHARS) break;
    blocks.push(block);
    total += 2 + block.length;
  }
  return blocks;
}
