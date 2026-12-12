// /quiz: a personal, ephemeral quiz on one lesson. Multiple choice and true/false with
// buttons, fill-in-the-blank with a text modal, ordering with select menus in a modal.
// Linked students earn quiz XP exactly like on the site.
import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { and, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, schema } from "../../db";
import type { QuestionData } from "../../db/schema";
import { checkAnswer, shuffle } from "../../lib/answers";
import { updateProgress } from "../../lib/game";
import { award, todayQuizFactor } from "../../routes/learn";
import { XP } from "../../../shared/game";
import { SessionStore, type Ctx } from "../context";
import { lessonsInScope, questionCounts, scopedLesson, type ScopedLesson } from "../guilds";
import type { Copy, Loc } from "../i18n";
import { logEvent } from "../events";
import { emo } from "../emoji";
import { quizMistakes, reviews } from "../review";
import { answerScene, questionScene, quizResultScene, revealScene } from "../scenes";
import { capOptions, shapeOf, shapesFor, type ShapeName } from "../shapes";
import { ButtonStyle, button, cid, clip, cmd, line, linkButton, note, quoteBlock, row, siteUrl, type SceneMessage } from "../ui";
import { deliver } from "./deliver";

type Question = typeof schema.question.$inferSelect;
const QUIZ_TYPES = ["mc", "tf", "fill", "order"] as const;
const QUIZ_LENGTH = 5;

export interface QuizSession {
  createdAt: number;
  discordId: string;
  lesson: ScopedLesson;
  questions: Question[];
  /** Ordering questions: the shuffled items shown to this player. */
  shown: Map<number, string[]>;
  index: number;
  results: (boolean | null)[];
  answers: string[];
}

const sessions = new SessionStore<QuizSession>(45 * 60_000);

/** The right answer, readable. */
export function answerText(d: QuestionData, c: Copy): string {
  switch (d.type) {
    case "mc":
      return `${emo.shapeTxt(shapeOf(d.options, d.answer, d.answer) ?? "triangle")} ${d.options[d.answer]}`;
    case "tf":
      return d.answer ? c.common.true : c.common.false;
    case "fill":
      return d.answers[0] ?? "";
    case "order":
      return d.items.map((x, i) => `${i + 1}. ${x}`).join(" · ");
    case "open":
      return d.modelAnswer;
  }
}

/** The right answer as plain text (pictures can't draw emoji). */
function answerPlain(d: QuestionData) {
  switch (d.type) {
    case "mc":
      return d.options[d.answer] ?? "";
    case "tf":
      return d.answer ? "Waar" : "Niet waar";
    case "fill":
      return d.answers[0] ?? "";
    case "order":
      return d.items.join(" · ");
    case "open":
      return d.modelAnswer;
  }
}

/** Lessons of this server with at least 3 quiz questions. */
function quizzableLessons(guildId: string | null) {
  const lessons = lessonsInScope(guildId);
  const counts = questionCounts(lessons.map((l) => l.id), ["mc", "tf", "fill"]);
  return lessons.filter((l) => (counts.get(l.id) ?? 0) >= 3);
}

function pickQuestions(lessonId: string) {
  const qs = db
    .select()
    .from(schema.question)
    .where(and(eq(schema.question.lessonId, lessonId), inArray(schema.question.type, [...QUIZ_TYPES])))
    .all()
    // Ordering fits a modal with at most 5 selects.
    .filter((q) => q.data.type !== "order" || q.data.items.length <= 5);
  return shuffle(qs)
    .slice(0, QUIZ_LENGTH)
    .sort((a, b) => a.difficulty - b.difficulty);
}

const letter = (n: number) => String.fromCharCode(65 + n);
const BUTTONS_PER_ROW = 5;

function chipsOf(s: QuizSession, c: Copy) {
  return [c.quiz.chip(s.index + 1, s.questions.length), clip(`${s.lesson.code} ${s.lesson.title}`, 40)];
}

/**
 * The options a choice question shows (at most six, the right one always among them): Waar / Niet
 * waar for true/false. `right` is the place of the right one; `index` maps a place to the option
 * in the question (multiple choice).
 */
function choiceOf(d: QuestionData, c: Copy): { options: string[]; shapes: ShapeName[]; right: number; index: number[] } | null {
  if (d.type === "mc") {
    const { options, index } = capOptions(d.options, d.answer);
    return { options, shapes: shapesFor("mc", options.length), right: index.indexOf(d.answer), index };
  }
  if (d.type === "tf") return { options: [c.common.true, c.common.false], shapes: shapesFor("tf", 2), right: d.answer ? 0 : 1, index: [] };
  return null;
}

async function questionMessage(sid: string, s: QuizSession, c: Copy, loc: Loc): Promise<SceneMessage> {
  const q = s.questions[s.index]!;
  const d = q.data;
  const chips = chipsOf(s, c);
  const base = { theme: "quiz" as const, chips, prompt: q.prompt };
  const choice = choiceOf(d, c);
  if (choice) {
    const scene = await questionScene({ ...base, kind: "choice", options: choice.options, shapes: choice.shapes }, loc);
    const buttons = choice.options.map((o, i) => {
      // True/false: the answer is 1 for Waar, 0 for Niet waar.
      const value = d.type === "tf" ? (i === 0 ? 1 : 0) : i;
      return button(cid("quiz", "a", sid, s.index, value), clip(o, 60), ButtonStyle.Secondary, { emoji: emo.shapeBtn(choice.shapes[i]!) });
    });
    const rows = [];
    for (let k = 0; k < buttons.length; k += BUTTONS_PER_ROW) rows.push(row(...buttons.slice(k, k + BUTTONS_PER_ROW)));
    return { scene, rows };
  }
  if (d.type === "fill") {
    const scene = await questionScene({ ...base, kind: "fill" }, loc);
    return { scene, rows: [row(button(cid("quiz", "fill", sid, s.index), c.quiz.fillButton, ButtonStyle.Primary))] };
  }
  const scene = await questionScene({ ...base, kind: "order", items: shownItems(s, s.index) }, loc);
  return { scene, rows: [row(button(cid("quiz", "order", sid, s.index), c.quiz.orderButton, ButtonStyle.Primary))] };
}

function shownItems(s: QuizSession, index: number) {
  let items = s.shown.get(index);
  const d = s.questions[index]!.data;
  if (!items && d.type === "order") {
    items = shuffle(d.items);
    if (items.every((x, i) => x === d.items[i])) items = [...d.items].reverse();
    s.shown.set(index, items);
  }
  return items ?? [];
}

/** What the player gave, for the picture: the choice index, or the typed / ordered text. */
interface Given {
  mine: number | null;
  yours: string;
}

async function feedbackMessage(sid: string, s: QuizSession, c: Copy, loc: Loc, correct: boolean, given: Given): Promise<SceneMessage> {
  const q = s.questions[s.index]!;
  const d = q.data;
  const last = s.index + 1 >= s.questions.length;
  const base = { theme: "quiz" as const, chips: chipsOf(s, c), prompt: q.prompt };
  const choice = choiceOf(d, c);
  const scene = choice
    ? await revealScene({ ...base, options: choice.options, shapes: choice.shapes, correct: [choice.right], mine: given.mine, summary: correct ? c.quiz.correct : c.quiz.wrong }, loc)
    : await answerScene({ ...base, yours: given.yours, right: d.type === "order" ? d.items.join(" · ") : answerPlain(d), correct }, loc);
  const explanation = "explanation" in d ? d.explanation.trim() : "";
  return {
    scene,
    blocks: explanation ? [quoteBlock(explanation)] : [],
    rows: [row(button(cid("quiz", "next", sid), last ? c.quiz.finish : c.quiz.next, ButtonStyle.Primary, { emoji: emo.btn(last ? "trophy" : "next") }))],
  };
}

async function finish(sid: string, s: QuizSession, ctx: Ctx): Promise<SceneMessage> {
  sessions.delete(sid);
  const { c, loc } = ctx;
  const max = s.questions.length;
  const correct = s.results.filter(Boolean).length;
  let xp = 0;
  if (ctx.me.userId) {
    const uid = ctx.me.userId;
    const factor = await todayQuizFactor(uid, s.lesson.id);
    const perfect = correct === max && max >= 5;
    await db.insert(schema.attempt).values({ id: nanoid(), userId: uid, lessonId: s.lesson.id, kind: "quiz", score: correct, maxScore: max });
    await updateProgress(uid, s.lesson.id, { quiz: max >= 5 ? correct / max : (correct / max) * 0.6 });
    const res = await award(uid, (correct * XP.quizCorrect + (perfect ? XP.quizPerfectBonus : 0)) * factor, "quiz", [{ kind: "quiz_submit", pct: correct / max, lessonId: s.lesson.id }]);
    xp = res.gained;
  }
  logEvent("quiz", { guildId: ctx.guildId, userId: ctx.me.discordId, detail: { lessonId: s.lesson.id, correct, max, linked: !!ctx.me.userId } });
  const lesson = `${s.lesson.code} ${s.lesson.title}`;
  const mistakes = quizMistakes(s, { true: c.common.true, false: c.common.false });
  const rows = [
    button(cid("quiz", "start", s.lesson.id), c.quiz.again, ButtonStyle.Primary),
    linkButton(siteUrl(`/lesson/${s.lesson.id}`), c.common.openSite),
  ];
  if (mistakes.length) {
    const reviewId = reviews.create({ ownerDiscordId: s.discordId, title: lesson, items: mistakes, createdAt: Date.now() });
    rows.unshift(button(cid("review", "q", reviewId), c.quiz.reviewButton, ButtonStyle.Secondary, { emoji: emo.btn("review") }));
  }
  const scene = await quizResultScene({ lesson, score: correct, total: max, xp: ctx.me.userId ? xp : null, dots: s.results.map(Boolean) }, loc);
  return { scene, blocks: ctx.me.userId ? [] : [line(c.common.linkHint(cmd("link")))], rows: [row(...rows)] };
}

/** /quiz [lesson] or the "quiz" button of /lesson. */
export async function startQuiz(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx, lessonId: string | null) {
  const { c } = ctx;
  let lesson: ScopedLesson | null = null;
  if (lessonId) {
    lesson = scopedLesson(ctx.guildId, lessonId);
    if (!lesson) return i.reply(note("wrong", c.common.lessonNotFound, { ephemeral: true }));
  } else {
    const options = quizzableLessons(ctx.guildId);
    if (!options.length) return i.reply(note("wrong", c.common.noContent, { ephemeral: true }));
    lesson = options[Math.floor(Math.random() * options.length)]!;
  }
  const questions = pickQuestions(lesson.id);
  if (questions.length < 1) return i.reply(note("wrong", c.quiz.noQuestions, { ephemeral: true }));
  const s: QuizSession = { createdAt: Date.now(), discordId: ctx.me.discordId, lesson, questions, shown: new Map(), index: 0, results: questions.map(() => null), answers: [] };
  const sid = sessions.create(s);
  return deliver(i, "reply", () => questionMessage(sid, s, c, ctx.loc));
}

function ownSession(i: ButtonInteraction | ModalSubmitInteraction, ctx: Ctx, sid: string) {
  const s = sessions.get(sid);
  if (!s) {
    void i.reply(note("timer", ctx.c.common.expired, { ephemeral: true })).catch(() => {});
    return null;
  }
  if (s.discordId !== ctx.me.discordId) {
    void i.reply(note("wrong", ctx.c.common.notYours, { ephemeral: true })).catch(() => {});
    return null;
  }
  return s;
}

/** Record the first answer to a question, then show the feedback. */
async function answer(i: ButtonInteraction | ModalSubmitInteraction, ctx: Ctx, sid: string, s: QuizSession, index: number, value: unknown, given: string, shown: Given) {
  if (index !== s.index || s.results[index] !== null) return i.deferUpdate();
  const q = s.questions[index]!;
  const correct = checkAnswer(q.data, value);
  s.results[index] = correct;
  s.answers[index] = given;
  if (ctx.me.userId) {
    const lastAt = new Date();
    db.insert(schema.questionResult)
      .values({ userId: ctx.me.userId, questionId: q.id, lastCorrect: correct, seen: 1, lastAt })
      .onConflictDoUpdate({
        target: [schema.questionResult.userId, schema.questionResult.questionId],
        set: { lastCorrect: correct, seen: sql`${schema.questionResult.seen} + 1`, lastAt },
      })
      .run();
  }
  const mode = i.isModalSubmit() && !i.isFromMessage() ? "reply" : "update";
  return deliver(i, mode, () => feedbackMessage(sid, s, ctx.c, ctx.loc, correct, shown));
}

export async function onQuizButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, a, b, cArg] = args;
  if (action === "start") return startQuiz(i, ctx, a ?? null);
  const sid = a!;
  const s = ownSession(i, ctx, sid);
  if (!s) return;
  if (action === "next") {
    if (s.results[s.index] === null) return i.deferUpdate();
    if (s.index + 1 >= s.questions.length) return deliver(i, "update", () => finish(sid, s, ctx));
    s.index++;
    return deliver(i, "update", () => questionMessage(sid, s, ctx.c, ctx.loc));
  }
  const index = Number(b);
  const q = s.questions[index];
  if (!q || index !== s.index) return i.deferUpdate();
  if (action === "a") {
    const v = Number(cArg);
    if (q.data.type === "mc") {
      // The button holds the place it shows in; the answer is the option there.
      const shown = choiceOf(q.data, ctx.c)!;
      const text = shown.options[v] ?? "";
      return answer(i, ctx, sid, s, index, shown.index[v] ?? -1, `${letter(v)}. ${text}`, { mine: v, yours: text });
    }
    if (q.data.type === "tf") {
      const label = v === 1 ? ctx.c.common.true : ctx.c.common.false;
      return answer(i, ctx, sid, s, index, v === 1, label, { mine: v === 1 ? 0 : 1, yours: label });
    }
    return i.deferUpdate();
  }
  if (action === "fill") {
    const modal = new ModalBuilder()
      .setCustomId(cid("quiz", "fillsubmit", sid, index))
      .setTitle(clip(ctx.c.quiz.fillModalTitle, 45))
      .addLabelComponents(
        new LabelBuilder()
          .setLabel(clip(ctx.c.quiz.fillLabel, 45))
          .setDescription(clip(q.prompt, 100))
          .setTextInputComponent(new TextInputBuilder().setCustomId("answer").setStyle(TextInputStyle.Short).setMaxLength(200).setPlaceholder(ctx.c.quiz.fillPlaceholder).setRequired(true)),
      );
    return i.showModal(modal);
  }
  if (action === "order") {
    const items = shownItems(s, index);
    const modal = new ModalBuilder().setCustomId(cid("quiz", "ordersubmit", sid, index)).setTitle(clip(ctx.c.quiz.orderModalTitle, 45));
    items.forEach((_, pos) =>
      modal.addLabelComponents(
        new LabelBuilder()
          .setLabel(clip(ctx.c.quiz.orderLabel(pos + 1), 45))
          .setStringSelectMenuComponent(
            new StringSelectMenuBuilder()
              .setCustomId(`p${pos}`)
              .setRequired(true)
              .addOptions(items.map((x, k) => ({ label: clip(x, 100), value: String(k) }))),
          ),
      ),
    );
    return i.showModal(modal);
  }
}

export async function onQuizModal(i: ModalSubmitInteraction, ctx: Ctx, args: string[]) {
  const [action, sid, idx] = args;
  const s = ownSession(i, ctx, sid!);
  if (!s) return;
  const index = Number(idx);
  if (action === "fillsubmit") {
    const value = i.fields.getTextInputValue("answer").trim();
    return answer(i, ctx, sid!, s, index, value, value, { mine: null, yours: value });
  }
  if (action === "ordersubmit") {
    const items = shownItems(s, index);
    const picked = items.map((_, pos) => items[Number(i.fields.getStringSelectValues(`p${pos}`)[0])] ?? "");
    return answer(i, ctx, sid!, s, index, picked, picked.map((x, k) => `${k + 1}. ${x}`).join(" · "), { mine: null, yours: picked.join(" · ") });
  }
}

export const quizLessonsForAutocomplete = quizzableLessons;
