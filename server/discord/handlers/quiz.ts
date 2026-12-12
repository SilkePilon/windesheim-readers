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
import type { Copy } from "../i18n";
import { logEvent } from "../events";
import { ANSWER_MARK, ButtonStyle, COLOR, LETTERS, button, card, cid, clip, linkButton, md, row, sep, siteUrl, text, v2, v2edit } from "../ui";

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
      return `${ANSWER_MARK[d.answer]} ${LETTERS[d.answer]}. ${d.options[d.answer]}`;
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

function questionView(sid: string, s: QuizSession, c: Copy) {
  const q = s.questions[s.index]!;
  const d = q.data;
  const box = card(COLOR.primary)
    .addTextDisplayComponents(text(`-# ${md(c.quiz.title(s.lesson.code, s.lesson.title))} · ${c.quiz.progress(s.index + 1, s.questions.length)}`))
    .addTextDisplayComponents(text(`### ${md(q.prompt)}`));
  if (d.type === "mc") {
    box.addTextDisplayComponents(text(d.options.map((o, i) => `${ANSWER_MARK[i]} **${LETTERS[i]}** ${md(o)}`).join("\n")));
    box.addSeparatorComponents(sep());
    box.addActionRowComponents(row(...d.options.slice(0, 5).map((o, i) => button(cid("quiz", "a", sid, s.index, i), `${LETTERS[i]}. ${clip(o, 70)}`, ButtonStyle.Secondary, { emoji: ANSWER_MARK[i] }))));
  } else if (d.type === "tf") {
    box.addActionRowComponents(
      row(
        button(cid("quiz", "a", sid, s.index, 1), c.common.true, ButtonStyle.Success, { emoji: "✅" }),
        button(cid("quiz", "a", sid, s.index, 0), c.common.false, ButtonStyle.Danger, { emoji: "❌" }),
      ),
    );
  } else if (d.type === "fill") {
    box.addActionRowComponents(row(button(cid("quiz", "fill", sid, s.index), c.quiz.fillButton, ButtonStyle.Primary, { emoji: "✏️" })));
  } else if (d.type === "order") {
    const items = shownItems(s, s.index);
    box.addTextDisplayComponents(text(items.map((x) => `• ${md(x)}`).join("\n")));
    box.addActionRowComponents(row(button(cid("quiz", "order", sid, s.index), c.quiz.orderButton, ButtonStyle.Primary, { emoji: "🔢" })));
  }
  return [box];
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

function feedbackView(sid: string, s: QuizSession, c: Copy, correct: boolean, given: string) {
  const q = s.questions[s.index]!;
  const last = s.index + 1 >= s.questions.length;
  const explanation = "explanation" in q.data ? q.data.explanation : "";
  const box = card(correct ? COLOR.mint : COLOR.pink)
    .addTextDisplayComponents(text(`-# ${md(c.quiz.title(s.lesson.code, s.lesson.title))} · ${c.quiz.progress(s.index + 1, s.questions.length)}`))
    .addTextDisplayComponents(text(`### ${correct ? "✅" : "❌"} ${correct ? c.quiz.correct : c.quiz.wrong}`))
    .addTextDisplayComponents(text(`${md(q.prompt)}\n${c.quiz.yourAnswer(md(given))}\n${c.quiz.answerWas(md(answerText(q.data, c)))}`));
  if (explanation) box.addSeparatorComponents(sep()).addTextDisplayComponents(text(`**${c.common.explanation}** · ${md(explanation)}`));
  box.addActionRowComponents(row(button(cid("quiz", "next", sid), last ? c.quiz.finish : c.quiz.next, ButtonStyle.Primary, { emoji: last ? "🏁" : "➡️" })));
  return [box];
}

async function finish(sid: string, s: QuizSession, ctx: Ctx) {
  sessions.delete(sid);
  const { c } = ctx;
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
  const perfect = correct === max;
  const box = card(perfect ? COLOR.gold : COLOR.primary)
    .addTextDisplayComponents(text(`## ${perfect ? "🏆" : "🎯"} ${c.quiz.resultTitle}`))
    .addTextDisplayComponents(text(`${md(c.quiz.title(s.lesson.code, s.lesson.title))}\n${c.quiz.score(correct, max)}${perfect ? `\n${c.quiz.perfect}` : ""}`))
    .addTextDisplayComponents(text(s.results.map((r) => (r ? "🟩" : "🟥")).join(" ")));
  if (xp > 0) box.addTextDisplayComponents(text(`**${c.common.xp(xp)}**`));
  if (!ctx.me.userId) box.addSeparatorComponents(sep()).addTextDisplayComponents(text(`-# ${c.common.linkHint}`));
  box.addActionRowComponents(
    row(button(cid("quiz", "start", s.lesson.id), c.quiz.again, ButtonStyle.Primary, { emoji: "🔁" }), linkButton(siteUrl(`/lesson/${s.lesson.id}`), c.common.openSite)),
  );
  return [box];
}

/** /quiz [lesson] or the "quiz" button of /lesson. */
export async function startQuiz(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx, lessonId: string | null) {
  const { c } = ctx;
  let lesson: ScopedLesson | null = null;
  if (lessonId) {
    lesson = scopedLesson(ctx.guildId, lessonId);
    if (!lesson) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.lessonNotFound))], { ephemeral: true }));
  } else {
    const options = quizzableLessons(ctx.guildId);
    if (!options.length) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.noContent))], { ephemeral: true }));
    lesson = options[Math.floor(Math.random() * options.length)]!;
  }
  const questions = pickQuestions(lesson.id);
  if (questions.length < 1) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.quiz.noQuestions))], { ephemeral: true }));
  const s: QuizSession = { createdAt: Date.now(), discordId: ctx.me.discordId, lesson, questions, shown: new Map(), index: 0, results: questions.map(() => null), answers: [] };
  const sid = sessions.create(s);
  return i.reply(v2(questionView(sid, s, c), { ephemeral: true }));
}

function ownSession(i: ButtonInteraction | ModalSubmitInteraction, ctx: Ctx, sid: string) {
  const s = sessions.get(sid);
  if (!s) {
    void i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(ctx.c.common.expired))], { ephemeral: true })).catch(() => {});
    return null;
  }
  if (s.discordId !== ctx.me.discordId) {
    void i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(ctx.c.common.notYours))], { ephemeral: true })).catch(() => {});
    return null;
  }
  return s;
}

/** Record the first answer to a question, then show the feedback. */
async function answer(i: ButtonInteraction | ModalSubmitInteraction, ctx: Ctx, sid: string, s: QuizSession, index: number, value: unknown, given: string) {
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
  const view = feedbackView(sid, s, ctx.c, correct, given);
  if (i.isModalSubmit()) return i.isFromMessage() ? i.update(v2edit(view)) : i.reply(v2(view, { ephemeral: true }));
  return i.update(v2edit(view));
}

export async function onQuizButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, a, b, cArg] = args;
  if (action === "start") return startQuiz(i, ctx, a ?? null);
  const sid = a!;
  const s = ownSession(i, ctx, sid);
  if (!s) return;
  if (action === "next") {
    if (s.results[s.index] === null) return i.deferUpdate();
    if (s.index + 1 >= s.questions.length) return i.update(v2edit(await finish(sid, s, ctx)));
    s.index++;
    return i.update(v2edit(questionView(sid, s, ctx.c)));
  }
  const index = Number(b);
  const q = s.questions[index];
  if (!q || index !== s.index) return i.deferUpdate();
  if (action === "a") {
    const v = Number(cArg);
    if (q.data.type === "mc") return answer(i, ctx, sid, s, index, v, `${LETTERS[v]}. ${q.data.options[v] ?? ""}`);
    if (q.data.type === "tf") return answer(i, ctx, sid, s, index, v === 1, v === 1 ? ctx.c.common.true : ctx.c.common.false);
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
    return answer(i, ctx, sid!, s, index, value, value);
  }
  if (action === "ordersubmit") {
    const items = shownItems(s, index);
    const picked = items.map((_, pos) => items[Number(i.fields.getStringSelectValues(`p${pos}`)[0])] ?? "");
    return answer(i, ctx, sid!, s, index, picked, picked.map((x, k) => `${k + 1}. ${x}`).join(" · "));
  }
}

export const quizLessonsForAutocomplete = quizzableLessons;
