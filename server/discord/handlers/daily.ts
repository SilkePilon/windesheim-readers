// Question of the day: per server a channel and hour (Europe/Amsterdam). One multiple-choice
// or true/false question from the server's readers; everyone answers once with the buttons
// (private feedback); the post shows a live count and reveals the answer after 23 hours.
import { ChannelType, PermissionFlagsBits, type ButtonInteraction, type ChatInputCommandInteraction, type Message } from "discord.js";
import { and, count, desc, eq, gte, inArray, lt, notInArray } from "drizzle-orm";
import { db, schema } from "../../db";
import { checkAnswer, shuffle } from "../../lib/answers";
import { dayKey, hourInTz, previousDay, startOfDay } from "../../lib/time";
import { award } from "../../routes/learn";
import { getClient } from "../client";
import type { Ctx } from "../context";
import { guildSettings, lessonsInScope, listGuilds, updateGuildSettings } from "../guilds";
import { copy, type Loc } from "../i18n";
import { logEvent, recordError } from "../events";
import { answerText } from "./quiz";
import { ANSWER_MARK, ButtonStyle, COLOR, LETTERS, button, card, cid, clip, md, relTime, row, sep, text, v2, v2edit } from "../ui";

const DAILY_XP = 10;
const OPEN_MS = 23 * 3600_000;

type Daily = typeof schema.discordDaily.$inferSelect;

function stats(d: Daily) {
  const rows = db
    .select({ correct: schema.discordDailyAnswer.correct, n: count() })
    .from(schema.discordDailyAnswer)
    .where(and(eq(schema.discordDailyAnswer.guildId, d.guildId), eq(schema.discordDailyAnswer.day, d.day)))
    .groupBy(schema.discordDailyAnswer.correct)
    .all();
  const total = rows.reduce((a, r) => a + r.n, 0);
  return { total, correct: rows.find((r) => r.correct)?.n ?? 0 };
}

function render(d: Daily, loc: Loc) {
  const c = copy(loc);
  const q = db.select().from(schema.question).where(eq(schema.question.id, d.questionId)).get();
  if (!q) return [card(COLOR.muted).addTextDisplayComponents(text(c.daily.closed))];
  const lesson = db.select({ code: schema.lesson.code, title: schema.lesson.title }).from(schema.lesson).where(eq(schema.lesson.id, q.lessonId)).get();
  const s = stats(d);
  const data = q.data;
  const head = `## ☀️ ${c.daily.title}\n-# ${d.day}${lesson ? ` · ${md(lesson.code)} ${md(lesson.title)}` : ""}`;
  const box = card(d.closed ? COLOR.mint : COLOR.gold)
    .addTextDisplayComponents(text(head))
    .addTextDisplayComponents(text(`### ${md(q.prompt)}`));
  if (data.type === "mc") box.addTextDisplayComponents(text(data.options.map((o, i) => `${ANSWER_MARK[i]} **${LETTERS[i]}** ${md(o)}`).join("\n")));
  if (d.closed) {
    box.addSeparatorComponents(sep()).addTextDisplayComponents(text(`${c.quiz.answerWas(md(answerText(data, c)))}\n${c.daily.result(s.correct, s.total)}`));
    const expl = "explanation" in data ? data.explanation : "";
    if (expl) box.addTextDisplayComponents(text(`> ${md(clip(expl, 600))}`));
    return [box];
  }
  if (data.type === "tf")
    box.addActionRowComponents(
      row(
        button(cid("daily", "ans", d.guildId, d.day, 1), c.common.true, ButtonStyle.Success, { emoji: "✅" }),
        button(cid("daily", "ans", d.guildId, d.day, 0), c.common.false, ButtonStyle.Danger, { emoji: "❌" }),
      ),
    );
  else if (data.type === "mc")
    box.addActionRowComponents(row(...data.options.slice(0, 5).map((o, i) => button(cid("daily", "ans", d.guildId, d.day, i), `${LETTERS[i]}. ${clip(o, 60)}`, ButtonStyle.Secondary, { emoji: ANSWER_MARK[i] }))));
  box.addSeparatorComponents(sep()).addTextDisplayComponents(text(`-# ${c.daily.answers(s.total)} · ${c.daily.closes(relTime(d.createdAt.getTime() + OPEN_MS))}`));
  return [box];
}

async function messageOf(d: Daily): Promise<Message | null> {
  if (!d.messageId) return null;
  try {
    const ch = await getClient()?.channels.fetch(d.channelId);
    return ch?.isTextBased() ? await ch.messages.fetch(d.messageId) : null;
  } catch {
    return null;
  }
}

const pendingEdits = new Map<string, ReturnType<typeof setTimeout>>();
/** Refresh the post (counts), at most every 3 seconds. */
function refresh(d: Daily) {
  const key = `${d.guildId}:${d.day}`;
  if (pendingEdits.has(key)) return;
  pendingEdits.set(
    key,
    setTimeout(async () => {
      pendingEdits.delete(key);
      try {
        const fresh = db.select().from(schema.discordDaily).where(and(eq(schema.discordDaily.guildId, d.guildId), eq(schema.discordDaily.day, d.day))).get();
        if (!fresh) return;
        const msg = await messageOf(fresh);
        await msg?.edit(v2edit(render(fresh, guildSettings(d.guildId).locale)));
      } catch (err) {
        recordError("daily edit", err);
      }
    }, 3_000),
  );
}

function pickQuestion(guildId: string) {
  const lessonIds = lessonsInScope(guildId).map((l) => l.id);
  if (!lessonIds.length) return null;
  const recent = db
    .select({ id: schema.discordDaily.questionId })
    .from(schema.discordDaily)
    .where(eq(schema.discordDaily.guildId, guildId))
    .orderBy(desc(schema.discordDaily.day))
    .limit(120)
    .all()
    .map((r) => r.id);
  const where = and(inArray(schema.question.lessonId, lessonIds), inArray(schema.question.type, ["mc", "tf"]));
  let qs = db
    .select({ id: schema.question.id })
    .from(schema.question)
    .where(recent.length ? and(where, notInArray(schema.question.id, recent)) : where)
    .all();
  if (!qs.length) qs = db.select({ id: schema.question.id }).from(schema.question).where(where).all();
  return shuffle(qs)[0]?.id ?? null;
}

/** Post today's question in a server now (no-op if it already has one today). */
export async function postDaily(guildId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: "NO_CHANNEL" | "ALREADY" | "NO_QUESTIONS" | "SEND_FAILED" }> {
  const gs = guildSettings(guildId);
  if (!gs.dailyChannelId) return { ok: false, error: "NO_CHANNEL" };
  const day = dayKey(now);
  const questionId = pickQuestion(guildId);
  if (!questionId) return { ok: false, error: "NO_QUESTIONS" };
  const claimed = db
    .insert(schema.discordDaily)
    .values({ guildId, day, channelId: gs.dailyChannelId, questionId })
    .onConflictDoNothing()
    .returning()
    .all()[0];
  if (!claimed) return { ok: false, error: "ALREADY" };
  try {
    const ch = await getClient()?.channels.fetch(gs.dailyChannelId);
    if (!ch?.isSendable()) throw new Error("daily channel not sendable");
    const msg = await ch.send(v2(render(claimed, gs.locale)));
    db.update(schema.discordDaily).set({ messageId: msg.id }).where(and(eq(schema.discordDaily.guildId, guildId), eq(schema.discordDaily.day, day))).run();
    logEvent("daily_post", { guildId, detail: { questionId } });
    return { ok: true };
  } catch (err) {
    recordError("daily post", err);
    db.delete(schema.discordDaily).where(and(eq(schema.discordDaily.guildId, guildId), eq(schema.discordDaily.day, day))).run();
    return { ok: false, error: "SEND_FAILED" };
  }
}

/** Every minute: close yesterday's posts, post today's where the hour has come. */
export async function dailyTick(now = new Date()) {
  const open = db
    .select()
    .from(schema.discordDaily)
    .where(and(eq(schema.discordDaily.closed, false), lt(schema.discordDaily.createdAt, new Date(now.getTime() - OPEN_MS))))
    .all();
  for (const d of open) {
    db.update(schema.discordDaily).set({ closed: true }).where(and(eq(schema.discordDaily.guildId, d.guildId), eq(schema.discordDaily.day, d.day))).run();
    const msg = await messageOf(d);
    await msg?.edit(v2edit(render({ ...d, closed: true }, guildSettings(d.guildId).locale))).catch((err) => recordError("daily close", err));
  }
  const today = dayKey(now);
  const hour = hourInTz(now);
  for (const g of listGuilds()) {
    if (!g.active) continue;
    const gs = guildSettings(g.guildId);
    if (!gs.dailyChannelId || hour < gs.dailyHour) continue;
    const has = db.select({ day: schema.discordDaily.day }).from(schema.discordDaily).where(and(eq(schema.discordDaily.guildId, g.guildId), eq(schema.discordDaily.day, today))).get();
    if (!has) await postDaily(g.guildId, now);
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startDailyScheduler() {
  stopDailyScheduler();
  const run = () => void dailyTick().catch((err) => recordError("daily tick", err));
  run();
  timer = setInterval(run, 60_000);
}
export function stopDailyScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Days in a row this person answered the daily question in this server (ending today). */
function dailyStreak(guildId: string, discordId: string, today: string) {
  const days = new Set(
    db
      .select({ day: schema.discordDailyAnswer.day })
      .from(schema.discordDailyAnswer)
      .where(and(eq(schema.discordDailyAnswer.guildId, guildId), eq(schema.discordDailyAnswer.discordUserId, discordId)))
      .all()
      .map((r) => r.day),
  );
  let n = 0;
  for (let d = today; days.has(d); d = previousDay(d)) n++;
  return n;
}

/** The daily question pays XP once a day per student, however many servers they answer in. */
function paidToday(userId: string) {
  return !!db
    .select({ id: schema.xpEvent.id })
    .from(schema.xpEvent)
    .where(and(eq(schema.xpEvent.userId, userId), eq(schema.xpEvent.reason, "discord_daily"), gte(schema.xpEvent.createdAt, startOfDay())))
    .get();
}

export async function onDailyButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, guildId, day, value] = args;
  const { c } = ctx;
  if (action !== "ans") return i.deferUpdate();
  const d = db.select().from(schema.discordDaily).where(and(eq(schema.discordDaily.guildId, guildId!), eq(schema.discordDaily.day, day!))).get();
  if (!d || d.closed) return i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(c.daily.closed))], { ephemeral: true }));
  const q = db.select().from(schema.question).where(eq(schema.question.id, d.questionId)).get();
  if (!q) return i.deferUpdate();
  const answer = q.data.type === "tf" ? Number(value) === 1 : Number(value);
  const correct = checkAnswer(q.data, answer);
  const inserted = db.insert(schema.discordDailyAnswer).values({ guildId: d.guildId, day: d.day, discordUserId: ctx.me.discordId, correct }).onConflictDoNothing().returning().all();
  if (!inserted.length) return i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(c.daily.already))], { ephemeral: true }));
  let xp = 0;
  if (ctx.me.userId && correct && !paidToday(ctx.me.userId)) xp = (await award(ctx.me.userId, DAILY_XP, "discord_daily")).gained;
  logEvent("daily_answer", { guildId: d.guildId, userId: ctx.me.discordId, detail: { correct } });
  const streak = dailyStreak(d.guildId, ctx.me.discordId, d.day);
  const expl = "explanation" in q.data ? q.data.explanation : "";
  const box = card(correct ? COLOR.mint : COLOR.pink)
    .addTextDisplayComponents(text(`### ${correct ? "✅" : "❌"} ${correct ? c.quiz.correct : c.quiz.wrong}`))
    .addTextDisplayComponents(text(`${c.quiz.answerWas(md(answerText(q.data, c)))}${expl ? `\n> ${md(clip(expl, 500))}` : ""}`))
    .addTextDisplayComponents(text(`${xp ? `**${c.common.xp(xp)}** · ` : ""}${c.daily.streak(streak)}${ctx.me.userId ? "" : `\n-# ${c.common.linkHint}`}`));
  refresh(d);
  return i.reply(v2([box], { ephemeral: true }));
}

/** /daily channel hour | off */
export async function onDailyCommand(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!ctx.guildId) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.guildOnly))], { ephemeral: true }));
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.daily.noPerm))], { ephemeral: true }));
  if (i.options.getBoolean("off")) {
    updateGuildSettings(ctx.guildId, { dailyChannelId: null });
    return i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(c.daily.off))], { ephemeral: true }));
  }
  const channel = i.options.getChannel("channel", false, [ChannelType.GuildText, ChannelType.GuildAnnouncement]) ?? i.channel;
  const hour = Math.min(23, Math.max(0, i.options.getInteger("hour") ?? guildSettings(ctx.guildId).dailyHour));
  if (!channel) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.error))], { ephemeral: true }));
  updateGuildSettings(ctx.guildId, { dailyChannelId: channel.id, dailyHour: hour });
  return i.reply(v2([card(COLOR.mint).addTextDisplayComponents(text(`☀️ ${c.daily.set(`<#${channel.id}>`, hour)}`))], { ephemeral: true }));
}
