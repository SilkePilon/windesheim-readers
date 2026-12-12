// Question of the day: per server a channel and hour (Europe/Amsterdam). One multiple-choice
// or true/false question from the server's readers; everyone answers once with the buttons
// (private feedback); the post shows a live count and reveals the answer after 23 hours.
import {
  ChannelSelectMenuBuilder,
  ChannelType,
  LabelBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  RadioGroupBuilder,
  RadioGroupOptionBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
  type ModalSubmitInteraction,
} from "discord.js";
import { and, count, desc, eq, gte, inArray, lt, notInArray } from "drizzle-orm";
import { db, schema } from "../../db";
import type { QuestionData } from "../../db/schema";
import { shuffle } from "../../lib/answers";
import { dayKey, hourInTz, previousDay, startOfDay } from "../../lib/time";
import { award } from "../../routes/learn";
import { getClient } from "../client";
import type { Ctx } from "../context";
import { guildSettings, lessonsInScope, listGuilds, updateGuildSettings } from "../guilds";
import { copy, type Copy, type Loc } from "../i18n";
import { logEvent, recordError } from "../events";
import { emo } from "../emoji";
import { questionScene, revealScene, type Scene } from "../scenes";
import { capOptions, shapesFor } from "../shapes";
import { ButtonStyle, button, cid, clip, cmd, editKeep, line, md, note, quoteBlock, relTime, row, sceneEdit, sceneMessage } from "../ui";

const DAILY_XP = 10;
const OPEN_MS = 23 * 3600_000;
const HOURS = Array.from({ length: 18 }, (_, i) => i + 6);
const hhmm = (h: number) => `${String(h).padStart(2, "0")}:00`;

type Daily = typeof schema.discordDaily.$inferSelect;
type DailyData = Extract<QuestionData, { type: "mc" | "tf" }>;

/** Everything the post needs, so the picture and the text can be built without the database. */
export interface DailyViewData {
  guildId: string;
  day: string;
  prompt: string;
  data: DailyData;
  lesson: { code: string; title: string } | null;
  /** Answers per option, in the order shown. */
  counts: number[];
  total: number;
  correct: number;
  closed: boolean;
  closesAt: number;
}

/**
 * The options as shown (at most six, the right one always among them; true/false: Waar, Niet
 * waar) and the place of the right one. Buttons, answers (`choice`) and counts use these places.
 */
function optionsOf(data: DailyData, c: Copy) {
  if (data.type === "tf") return { options: [c.common.true, c.common.false], right: data.answer ? 0 : 1, shapes: shapesFor("tf", 2) };
  const { options, index } = capOptions(data.options, data.answer);
  return { options, right: index.indexOf(data.answer), shapes: shapesFor("mc", options.length) };
}

/** The right answer with its shape, for an ephemeral answer. */
export function rightAnswerText(data: DailyData, c: Copy) {
  const o = optionsOf(data, c);
  return `${emo.shapeTxt(o.shapes[o.right]!)} ${md(o.options[o.right] ?? "")}`;
}

/**
 * Share per option, 0-100, of all `total` answers (all zero when nobody answered). Answers on no
 * option (old wrong multiple-choice ones, see viewOf) keep their share hidden, so the shown
 * shares and the hidden one add up to 100 and the right option shows what "x van y goed" says.
 * Each share is rounded down, and the points left go to the biggest leftovers (largest remainder).
 */
export function dailyPercents(counts: number[], total = counts.reduce((a, n) => a + n, 0)) {
  const known = counts.reduce((a, n) => a + n, 0);
  const all = [...counts, Math.max(0, total - known)];
  const sum = known + all.at(-1)!;
  if (!sum) return counts.map(() => 0);
  const shares = all.map((n) => Math.floor((n * 100) / sum));
  const left = 100 - shares.reduce((a, n) => a + n, 0);
  const byLeftover = all.map((n, i) => ({ i, rest: (n * 100) % sum })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of byLeftover.slice(0, left)) shares[i]!++;
  return shares.slice(0, counts.length);
}

const dateChip = (day: string, loc: Loc) => new Date(`${day}T12:00:00Z`).toLocaleDateString(loc === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function chipsOf(v: DailyViewData, loc: Loc) {
  return [dateChip(v.day, loc), ...(v.lesson ? [clip(`${v.lesson.code} ${v.lesson.title}`, 40)] : [])];
}

/** Text and buttons of the post: they change on every answer, the picture does not. */
export function dailyBody(v: DailyViewData, loc: Loc) {
  const c = copy(loc);
  const o = optionsOf(v.data, c);
  const expl = v.data.explanation;
  if (v.closed) {
    return {
      blocks: [line(c.daily.closed, v.total ? c.daily.score(v.correct, v.total) : c.daily.nobody), ...(expl ? [quoteBlock(expl, 600)] : [])],
      rows: [],
    };
  }
  const buttons = o.options.map((label, i) =>
    button(cid("daily", "ans", v.guildId, v.day, v.data.type === "tf" ? (i === 0 ? 1 : 0) : i), clip(label, 60), ButtonStyle.Secondary, { emoji: emo.shapeBtn(o.shapes[i]!) }),
  );
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(row(...buttons.slice(i, i + 5)));
  return { blocks: [line(c.daily.answers(v.total), c.daily.closes(relTime(v.closesAt)))], rows };
}

export async function dailyScene(v: DailyViewData, loc: Loc): Promise<Scene> {
  const c = copy(loc);
  const o = optionsOf(v.data, c);
  const chips = chipsOf(v, loc);
  if (v.closed) {
    return revealScene(
      { theme: "daily", title: c.daily.title, chips, prompt: v.prompt, options: o.options, shapes: o.shapes, correct: [o.right], percents: dailyPercents(v.counts, v.total), summary: v.total ? c.daily.score(v.correct, v.total) : c.daily.nobody },
      loc,
    );
  }
  return questionScene({ theme: "daily", title: c.daily.title, chips, prompt: v.prompt, kind: "choice", options: o.options, shapes: o.shapes }, loc);
}

/** The post: picture, text line and buttons. */
export async function dailyView(v: DailyViewData, loc: Loc) {
  return { scene: await dailyScene(v, loc), ...dailyBody(v, loc) };
}

/** The post's data from the database: the question, its lesson and the answers so far. */
export function viewOf(d: Daily): DailyViewData | null {
  const q = db.select().from(schema.question).where(eq(schema.question.id, d.questionId)).get();
  if (!q || (q.data.type !== "mc" && q.data.type !== "tf")) return null;
  const lesson = db.select({ code: schema.lesson.code, title: schema.lesson.title }).from(schema.lesson).where(eq(schema.lesson.id, q.lessonId)).get() ?? null;
  const rows = db
    .select({ choice: schema.discordDailyAnswer.choice, correct: schema.discordDailyAnswer.correct, n: count() })
    .from(schema.discordDailyAnswer)
    .where(and(eq(schema.discordDailyAnswer.guildId, d.guildId), eq(schema.discordDailyAnswer.day, d.day)))
    .groupBy(schema.discordDailyAnswer.choice, schema.discordDailyAnswer.correct)
    .all();
  // Counted by the place each option shows in (see optionsOf).
  const places = q.data.type === "mc" ? capOptions(q.data.options, q.data.answer).index : [0, 1];
  const right = q.data.type === "mc" ? places.indexOf(q.data.answer) : q.data.answer ? 0 : 1;
  const nOptions = places.length;
  const counts = Array.from({ length: nOptions }, () => 0);
  for (const r of rows) {
    // Answers from before v1.5 have no choice: a right one picked the right option and a wrong
    // true/false one the other; a wrong multiple-choice one is on no option (its share stays hidden).
    const at = r.choice ?? (r.correct ? right : q.data.type === "tf" ? 1 - right : null);
    if (at !== null && at >= 0 && at < nOptions) counts[at]! += r.n;
  }
  return {
    guildId: d.guildId,
    day: d.day,
    prompt: q.prompt,
    data: q.data,
    lesson,
    counts,
    total: rows.reduce((a, r) => a + r.n, 0),
    correct: rows.filter((r) => r.correct).reduce((a, r) => a + r.n, 0),
    closed: d.closed,
    closesAt: d.createdAt.getTime() + OPEN_MS,
  };
}

/** The picture of each open post, so the live counter can edit the text only. */
const postedScenes = new Map<string, Scene>();
const keyOf = (d: { guildId: string; day: string }) => `${d.guildId}:${d.day}`;

/** The /daily setup form, filled in with the server's current settings. */
export function dailyForm(o: { channelId: string | null; hour: number; enabled: boolean; loc: Loc }) {
  const f = copy(o.loc).daily.form;
  const channel = new ChannelSelectMenuBuilder()
    .setCustomId("channel")
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1)
    .setRequired(true);
  if (o.channelId) channel.setDefaultChannels(o.channelId);
  const time = new StringSelectMenuBuilder()
    .setCustomId("time")
    .setPlaceholder(f.placeholder)
    .setRequired(true)
    .addOptions(HOURS.map((h) => new StringSelectMenuOptionBuilder().setLabel(hhmm(h)).setValue(hhmm(h)).setDefault(h === o.hour)));
  const state = new RadioGroupBuilder()
    .setCustomId("state")
    .setRequired(true)
    .addOptions(
      new RadioGroupOptionBuilder().setLabel(f.on).setValue("on").setDefault(o.enabled),
      new RadioGroupOptionBuilder().setLabel(f.off).setValue("off").setDefault(!o.enabled),
    );
  return new ModalBuilder()
    .setCustomId(cid("daily", "form"))
    .setTitle(f.title)
    .addLabelComponents(
      new LabelBuilder().setLabel(f.channel).setDescription(f.channelHint).setChannelSelectMenuComponent(channel),
      new LabelBuilder().setLabel(f.time).setDescription(f.timeHint).setStringSelectMenuComponent(time),
      new LabelBuilder().setLabel(f.state).setRadioGroupComponent(state),
    );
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

/** Edit the open post with the current counts; the picture stays. */
export async function refreshDaily(d: { guildId: string; day: string }) {
  const key = keyOf(d);
  const fresh = db.select().from(schema.discordDaily).where(and(eq(schema.discordDaily.guildId, d.guildId), eq(schema.discordDaily.day, d.day))).get();
  const view = fresh && viewOf(fresh);
  if (!fresh || !view || fresh.closed) return;
  const msg = await messageOf(fresh);
  if (!msg) return;
  const loc = guildSettings(d.guildId).locale;
  const scene = postedScenes.get(key) ?? (await dailyScene(view, loc));
  postedScenes.set(key, scene);
  const body = dailyBody(view, loc);
  // A post from before pictures (v1.4) has none to keep: one full edit gives it its picture.
  if (msg.attachments.size === 0) await msg.edit(sceneEdit({ ...body, scene }));
  else await editKeep((p) => msg.edit(p), scene, body, msg);
}

const pendingEdits = new Map<string, ReturnType<typeof setTimeout>>();
/** Refresh the post (counts), at most every 3 seconds. */
function refresh(d: Daily) {
  const key = keyOf(d);
  if (pendingEdits.has(key)) return;
  pendingEdits.set(
    key,
    setTimeout(async () => {
      pendingEdits.delete(key);
      try {
        await refreshDaily(d);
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
    const view = viewOf(claimed);
    if (!view) throw new Error("daily question is not multiple choice or true/false");
    const body = await dailyView(view, gs.locale);
    const msg = await ch.send(sceneMessage(body));
    postedScenes.set(keyOf(claimed), body.scene);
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
    postedScenes.delete(keyOf(d));
    const view = viewOf({ ...d, closed: true });
    if (msg && view) await dailyView(view, guildSettings(d.guildId).locale).then((body) => msg.edit(sceneEdit(body))).catch((err) => recordError("daily close", err));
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
  if (!d || d.closed) return i.reply(note("timer", c.daily.closed, { ephemeral: true }));
  const q = db.select().from(schema.question).where(eq(schema.question.id, d.questionId)).get();
  if (!q || (q.data.type !== "mc" && q.data.type !== "tf")) return i.deferUpdate();
  // The button holds the place it shows in (true/false: 1 is Waar, in the first place).
  const choice = q.data.type === "tf" ? (Number(value) === 1 ? 0 : 1) : Number(value);
  const correct = choice === optionsOf(q.data, c).right;
  const inserted = db.insert(schema.discordDailyAnswer).values({ guildId: d.guildId, day: d.day, discordUserId: ctx.me.discordId, correct, choice }).onConflictDoNothing().returning().all();
  if (!inserted.length) return i.reply(note("timer", c.daily.already, { ephemeral: true }));
  let xp = 0;
  if (ctx.me.userId && correct && !paidToday(ctx.me.userId)) xp = (await award(ctx.me.userId, DAILY_XP, "discord_daily")).gained;
  logEvent("daily_answer", { guildId: d.guildId, userId: ctx.me.discordId, detail: { correct } });
  const streak = dailyStreak(d.guildId, ctx.me.discordId, d.day);
  refresh(d);
  return i.reply(
    note(
      correct ? "correct" : "wrong",
      [
        `**${correct ? c.quiz.correct : c.quiz.wrong}**`,
        c.quiz.answerWas(rightAnswerText(q.data, c)),
        q.data.explanation ? quoteBlock(q.data.explanation) : "",
        `${xp ? `${emo.txt("xp")} **${c.common.xp(xp)}** · ` : ""}${emo.txt("streak")} ${c.daily.streak(streak)}`,
        ctx.me.userId ? "" : line(c.common.linkHint(cmd("link"))),
      ]
        .filter(Boolean)
        .join("\n"),
      { ephemeral: true },
    ),
  );
}

/** /daily: opens the setup form (Manage Server). */
export async function onDailyCommand(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!ctx.guildId) return i.reply(note("wrong", c.common.guildOnly, { ephemeral: true }));
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return i.reply(note("wrong", c.daily.noPerm, { ephemeral: true }));
  const gs = guildSettings(ctx.guildId);
  const here = i.channel?.type === ChannelType.GuildText || i.channel?.type === ChannelType.GuildAnnouncement ? i.channelId : null;
  return i.showModal(dailyForm({ channelId: gs.dailyChannelId ?? here, hour: gs.dailyHour, enabled: !!gs.dailyChannelId, loc: ctx.loc }));
}

/** The submitted /daily form. */
export async function onDailyModal(i: ModalSubmitInteraction, ctx: Ctx, args: string[]) {
  const { c } = ctx;
  if (args[0] !== "form") return;
  if (!ctx.guildId) return i.reply(note("wrong", c.common.guildOnly, { ephemeral: true }));
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return i.reply(note("wrong", c.daily.noPerm, { ephemeral: true }));
  const channel = i.fields.getSelectedChannels("channel", true, [ChannelType.GuildText, ChannelType.GuildAnnouncement])?.first();
  const time = i.fields.getStringSelectValues("time")[0] ?? "";
  const hour = HOURS.find((h) => hhmm(h) === time);
  const on = i.fields.getRadioGroup("state", true) === "on";
  if (!channel || hour === undefined) return i.reply(note("wrong", c.common.error, { ephemeral: true }));
  if (!on) {
    updateGuildSettings(ctx.guildId, { dailyChannelId: null, dailyHour: hour });
    return i.reply(note("daily", c.daily.off, { ephemeral: true }));
  }
  updateGuildSettings(ctx.guildId, { dailyChannelId: channel.id, dailyHour: hour });
  return i.reply(note("daily", c.daily.set(`<#${channel.id}>`, time), { ephemeral: true }));
}
