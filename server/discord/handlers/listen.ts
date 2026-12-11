// Listening together: the bot joins a voice channel and plays a luisterles (lesson audio) or a
// weekly episode, chapter by chapter, with a control panel message. With checkpoints on, a
// quick question from the same lessons follows each chapter (read aloud when TTS is
// available); linked students who answer it right earn XP.
import { PermissionFlagsBits, type ButtonInteraction, type ChatInputCommandInteraction, type GuildMember, type Message, type VoiceBasedChannel } from "discord.js";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db";
import { chapterPath } from "../../ai/audio";
import { episodeChapterPath } from "../../ai/episodes";
import { checkAnswer, shuffle } from "../../lib/answers";
import { award } from "../../routes/learn";
import { getClient } from "../client";
import type { Ctx } from "../context";
import { guildSettings, lessonsInScope, readersInScope } from "../guilds";
import { copy, type Copy, type Loc } from "../i18n";
import { linkedUsers } from "../identity";
import { logEvent, recordError } from "../events";
import { GuildVoice } from "../voice/guild-voice";
import { speech, ttsAvailable } from "../voice/tts";
import { setVoiceStatus } from "../voice-status";
import { answerText } from "./quiz";
import { ANSWER_MARK, ButtonStyle, COLOR, LETTERS, bar, button, card, cid, clip, linkButton, md, relTime, row, sep, siteUrl, text, v2, v2edit } from "../ui";

const CHECKPOINT_SECONDS = 20;
const CHECKPOINT_XP = 5;

export interface ListenChapter {
  n: number;
  path: string;
  durationMs: number;
  title: string;
}

export interface ListenSource {
  key: string;
  title: string;
  chapters: ListenChapter[];
  lessonIds: string[];
  sitePath: string;
}

interface Checkpoint {
  token: string;
  questionId: string;
  message: Message | null;
  answers: Map<string, unknown>;
  done: () => void;
}

interface ListenSession {
  guildId: string;
  voiceChannelId: string;
  textChannelId: string;
  voice: GuildVoice;
  source: ListenSource;
  loc: Loc;
  index: number;
  chapterEndsAt: number;
  pausedAt: number | null;
  checkpoints: boolean;
  speak: boolean;
  startedBy: string;
  panel: Message | null;
  jumpTo: number | null;
  stopped: boolean;
  finished: boolean;
  checkpoint: Checkpoint | null;
  aloneSince: number | null;
  watch: ReturnType<typeof setInterval>;
  /** Unsubscribes from the voice's destroy notice. */
  offVoice: () => void;
  /** Set once end() ran; `ended` resolves then. */
  over: boolean;
  ended: Promise<void>;
  markEnded: () => void;
}

const sessions = new Map<string, ListenSession>();

export const liveListens = () =>
  [...sessions.values()].map((s) => ({
    guildId: s.guildId,
    voiceChannelId: s.voiceChannelId,
    title: s.source.title,
    chapter: s.index + 1,
    chapters: s.source.chapters.length,
    paused: s.pausedAt !== null,
  }));

// ---------- sources ----------

/** "l:<lessonId>" (lesson audio) or "e:<readerId>:<week>" (weekly episode), if it has audio and is in scope. */
export function resolveSource(guildId: string | null, key: string, c: Copy): ListenSource | null {
  const [kind, a, b] = key.split(":");
  if (kind === "l" && a) {
    const lesson = lessonsInScope(guildId).find((l) => l.id === a);
    if (!lesson) return null;
    const audio = db.select().from(schema.lessonAudio).where(eq(schema.lessonAudio.lessonId, a)).get();
    if (!audio?.chapters.length) return null;
    return {
      key,
      title: c.listen.lesson(lesson.code, lesson.title),
      // Lesson chapter titles are internal (never shown to students).
      chapters: audio.chapters.map((ch) => ({ n: ch.n, path: chapterPath(a, ch.n), durationMs: ch.durationMs, title: "" })),
      lessonIds: [a],
      sitePath: `/lesson/${a}`,
    };
  }
  if (kind === "e" && a && b) {
    const reader = readersInScope(guildId).find((r) => r.id === a);
    const week = Number(b);
    if (!reader || !Number.isInteger(week)) return null;
    const ep = db
      .select()
      .from(schema.readerEpisode)
      .where(and(eq(schema.readerEpisode.readerId, a), eq(schema.readerEpisode.week, week)))
      .get();
    if (!ep?.chapters.length) return null;
    const lessonIds = lessonsInScope(guildId, { readerId: a })
      .filter((l) => l.week === week)
      .map((l) => l.id);
    return {
      key,
      title: ep.title ? `${ep.title} · ${c.listen.episode(reader.title, week)}` : c.listen.episode(reader.title, week),
      chapters: ep.chapters.map((ch) => ({ n: ch.n, path: episodeChapterPath(a, week, ch.n), durationMs: ch.durationMs, title: ep.script?.chapters[ch.n - 1]?.title ?? "" })),
      lessonIds,
      sitePath: `/km/luisteren/${a}/${week}`,
    };
  }
  return null;
}

/** Everything playable in a server, for autocomplete: episodes first, then lesson audio. */
export function listenOptions(guildId: string | null, c: Copy, search = "", limit = 25) {
  const readers = readersInScope(guildId);
  const out: { name: string; value: string }[] = [];
  if (readers.length) {
    const eps = db
      .select({ readerId: schema.readerEpisode.readerId, week: schema.readerEpisode.week, title: schema.readerEpisode.title, chapters: schema.readerEpisode.chapters })
      .from(schema.readerEpisode)
      .where(inArray(schema.readerEpisode.readerId, readers.map((r) => r.id)))
      .all()
      .filter((e) => e.chapters.length);
    for (const e of eps) {
      const r = readers.find((x) => x.id === e.readerId)!;
      out.push({ name: clip(`🎙️ ${c.listen.episode(r.title, e.week)}${e.title ? ` · ${e.title}` : ""}`, 100), value: `e:${e.readerId}:${e.week}` });
    }
  }
  const lessons = lessonsInScope(guildId);
  if (lessons.length) {
    const withAudio = new Set(
      db
        .select({ lessonId: schema.lessonAudio.lessonId, chapters: schema.lessonAudio.chapters })
        .from(schema.lessonAudio)
        .where(inArray(schema.lessonAudio.lessonId, lessons.map((l) => l.id)))
        .all()
        .filter((a) => a.chapters.length)
        .map((a) => a.lessonId),
    );
    for (const l of lessons) if (withAudio.has(l.id)) out.push({ name: clip(`🎧 ${l.code} · ${l.title}`, 100), value: `l:${l.id}` });
  }
  const q = search.trim().toLowerCase();
  return (q ? out.filter((o) => o.name.toLowerCase().includes(q)) : out).slice(0, limit);
}

// ---------- panel ----------

function panel(s: ListenSession) {
  const c = copy(s.loc);
  const ch = s.source.chapters;
  if (s.stopped || s.finished) {
    return [
      card(COLOR.muted)
        .addTextDisplayComponents(text(`## 🎧 ${c.listen.title}\n${c.listen.nowPlaying(md(s.source.title))}`))
        .addTextDisplayComponents(text(s.finished ? c.listen.finished : c.listen.stopped))
        .addActionRowComponents(row(linkButton(siteUrl(s.source.sitePath), c.common.openSite))),
    ];
  }
  const list = ch
    .map((x, i) => `${i < s.index ? "✅" : i === s.index ? (s.pausedAt ? "⏸️" : "▶️") : "▫️"} ${c.listen.chapter(x.n, ch.length, x.title ? md(x.title) : "")}`)
    .slice(Math.max(0, s.index - 3), s.index + 6)
    .join("\n");
  const status = s.checkpoint ? `🧠 ${c.listen.checkpoint}…` : s.pausedAt ? c.listen.paused : c.listen.ends(relTime(s.chapterEndsAt));
  const box = card(COLOR.blue)
    .addTextDisplayComponents(text(`## 🎧 ${c.listen.title}\n${c.listen.nowPlaying(md(s.source.title))}`))
    .addTextDisplayComponents(text(`-# ${bar(s.index + (s.pausedAt ? 0 : 0.5), ch.length, 14)} · ${status}`))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(list))
    .addSeparatorComponents(sep())
    .addTextDisplayComponents(text(`-# ${c.listen.startedBy(md(s.startedBy))} · <#${s.voiceChannelId}>`))
    .addActionRowComponents(
      row(
        button(cid("listen", "prev", s.guildId), c.listen.prev, ButtonStyle.Secondary, { emoji: "⏮️", disabled: s.index === 0 }),
        s.pausedAt
          ? button(cid("listen", "resume", s.guildId), c.listen.resume, ButtonStyle.Success, { emoji: "▶️" })
          : button(cid("listen", "pause", s.guildId), c.listen.pause, ButtonStyle.Primary, { emoji: "⏸️" }),
        button(cid("listen", "next", s.guildId), c.listen.next, ButtonStyle.Secondary, { emoji: "⏭️", disabled: s.index + 1 >= ch.length }),
        button(cid("listen", "stop", s.guildId), c.listen.stop, ButtonStyle.Danger, { emoji: "⏹️" }),
      ),
    )
    .addActionRowComponents(
      row(
        button(cid("listen", "cp", s.guildId), c.listen.checkpoints(s.checkpoints), s.checkpoints ? ButtonStyle.Success : ButtonStyle.Secondary, { emoji: "🧠", disabled: !s.source.lessonIds.length }),
        linkButton(siteUrl(s.source.sitePath), c.common.openSite),
      ),
    );
  return [box];
}

async function updatePanel(s: ListenSession) {
  try {
    await s.panel?.edit(v2edit(panel(s)));
  } catch (err) {
    recordError("listen panel edit", err);
  }
}

// ---------- checkpoints ----------

function pickCheckpointQuestion(s: ListenSession) {
  if (!s.source.lessonIds.length) return null;
  const qs = db
    .select()
    .from(schema.question)
    .where(and(inArray(schema.question.lessonId, s.source.lessonIds), inArray(schema.question.type, ["mc", "tf"])))
    .all();
  return shuffle(qs)[0] ?? null;
}

async function runCheckpoint(s: ListenSession) {
  const q = pickCheckpointQuestion(s);
  if (!q) return;
  const c = copy(s.loc);
  const token = Date.now().toString(36);
  const cp: Checkpoint = { token, questionId: q.id, message: null, answers: new Map(), done: () => {} };
  const endsAt = Date.now() + CHECKPOINT_SECONDS * 1000;
  // Wait for the time, or until everyone in the channel answered (or stop/next/prev). Set up
  // first, so those take effect while the question is still being posted or spoken.
  const waited = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, CHECKPOINT_SECONDS * 1000);
    cp.done = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  s.checkpoint = cp;
  void updatePanel(s);
  const d = q.data;
  const options = d.type === "mc" ? d.options.map((o, i) => `${ANSWER_MARK[i]} **${LETTERS[i]}** ${md(o)}`).join("\n") : "";
  const buttons =
    d.type === "tf"
      ? row(
          button(cid("listen", "ans", s.guildId, token, 1), c.common.true, ButtonStyle.Success, { emoji: "✅" }),
          button(cid("listen", "ans", s.guildId, token, 0), c.common.false, ButtonStyle.Danger, { emoji: "❌" }),
        )
      : row(...(d.type === "mc" ? d.options.slice(0, 5) : []).map((o, i) => button(cid("listen", "ans", s.guildId, token, i), `${LETTERS[i]}. ${clip(o, 60)}`, ButtonStyle.Secondary, { emoji: ANSWER_MARK[i] })));
  const box = card(COLOR.gold)
    .addTextDisplayComponents(text(`### 🧠 ${c.listen.checkpoint}\n-# ${c.listen.checkpointIntro(CHECKPOINT_SECONDS)} · ${relTime(endsAt)}`))
    .addTextDisplayComponents(text(`**${md(q.prompt)}**${options ? `\n${options}` : ""}`))
    .addActionRowComponents(buttons);
  try {
    const channel = await getClient()?.channels.fetch(s.textChannelId);
    if (channel?.isSendable()) cp.message = await channel.send(v2([box]));
  } catch (err) {
    recordError("checkpoint post", err);
  }
  if (!cp.message) {
    cp.done();
    s.checkpoint = null;
    return;
  }
  s.voice.sfx("checkpoint", "now");
  if (s.speak) {
    const said = `${q.prompt} ${d.type === "mc" ? d.options.map((o, i) => `${LETTERS[i]}: ${o}.`).join(" ") : ""}`;
    void speech(said, s.loc)
      .then((spoken) => {
        if (spoken && s.checkpoint === cp && !s.stopped) s.voice.mp3(spoken);
      })
      .catch((err) => recordError("checkpoint speech", err));
  }
  await waited;
  s.voice.stop();
  // Reveal and award.
  const correctIds = [...cp.answers].filter(([, v]) => checkAnswer(q.data, v)).map(([id]) => id);
  const links = linkedUsers(correctIds);
  for (const uid of links.values()) await award(uid, CHECKPOINT_XP, "discord_checkpoint").catch(() => {});
  const reveal = card(COLOR.mint)
    .addTextDisplayComponents(text(`### 🧠 ${c.listen.checkpoint} · ${c.listen.checkpointCorrect(correctIds.length)}/${cp.answers.size}`))
    .addTextDisplayComponents(text(`**${md(q.prompt)}**\n${c.quiz.answerWas(md(answerText(q.data, c)))}`));
  const expl = "explanation" in q.data ? q.data.explanation : "";
  if (expl) reveal.addTextDisplayComponents(text(`> ${md(clip(expl, 500))}`));
  try {
    await cp.message?.edit(v2edit([reveal]));
  } catch (err) {
    recordError("checkpoint reveal", err);
  }
  s.voice.sfx("reveal");
  await s.voice.idle();
  s.checkpoint = null;
}

// ---------- the player loop ----------

function humansIn(s: ListenSession) {
  const ch = getClient()?.channels.cache.get(s.voiceChannelId) as VoiceBasedChannel | undefined;
  return ch ? [...ch.members.values()].filter((m) => !m.user.bot) : [];
}

async function run(s: ListenSession) {
  while (!s.stopped && s.index < s.source.chapters.length) {
    const ch = s.source.chapters[s.index]!;
    s.chapterEndsAt = Date.now() + ch.durationMs;
    s.pausedAt = null;
    void updatePanel(s);
    void setVoiceStatus(s.voiceChannelId, copy(s.loc).listen.status(s.source.title));
    s.voice.mp3(ch.path, "now");
    await s.voice.idle();
    if (s.stopped) break;
    if (s.jumpTo !== null) {
      s.index = s.jumpTo;
      s.jumpTo = null;
      continue;
    }
    const last = s.index + 1 >= s.source.chapters.length;
    if (s.checkpoints && !last) await runCheckpoint(s);
    if (s.stopped) break;
    if (s.jumpTo !== null) {
      s.index = s.jumpTo;
      s.jumpTo = null;
      continue;
    }
    s.index++;
  }
  if (!s.stopped) s.finished = true;
  await end(s);
}

async function end(s: ListenSession) {
  if (s.over) return;
  s.over = true;
  if (sessions.get(s.guildId) === s) sessions.delete(s.guildId);
  clearInterval(s.watch);
  s.offVoice();
  s.checkpoint?.done();
  try {
    await updatePanel(s);
    void setVoiceStatus(s.voiceChannelId, null);
    if (s.finished && s.voice.alive) {
      s.voice.sfx("fanfare", "now");
      await s.voice.idle();
    }
  } finally {
    s.voice.release();
    s.markEnded();
  }
  logEvent("listen_end", { guildId: s.guildId, detail: { source: s.source.key, finished: s.finished, chapter: s.index + 1 } });
}

/** Stop the listening session of a server; false when none runs. */
export function stopListen(guildId: string) {
  const s = sessions.get(guildId);
  if (!s) return false;
  stop(s);
  return true;
}

export function stopAllListens() {
  for (const s of [...sessions.values()]) stop(s);
}

function stop(s: ListenSession) {
  s.stopped = true;
  s.checkpoint?.done();
  s.voice.stop();
}

export interface StartListenInput {
  guildId: string;
  voiceChannelId: string;
  textChannelId: string;
  sourceKey: string;
  startedBy: string;
  interaction?: ChatInputCommandInteraction | ButtonInteraction;
}

export async function startListen(input: StartListenInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const gs = guildSettings(input.guildId);
  const c = copy(gs.locale);
  if (!gs.voice) return { ok: false, error: c.common.voiceOff };
  const source = resolveSource(input.guildId, input.sourceKey, c);
  if (!source) return { ok: false, error: c.listen.noAudio };
  const guild = getClient()?.guilds.cache.get(input.guildId);
  if (!guild) return { ok: false, error: c.common.botOffline };
  const existing = sessions.get(input.guildId);
  if (existing) {
    // Let the old session wind down and let go of the voice first (it shares it otherwise).
    stop(existing);
    await Promise.race([existing.ended, Bun.sleep(5_000)]);
  }
  const voice = await GuildVoice.join(guild, input.voiceChannelId, "listen");
  if (!voice) return { ok: false, error: c.common.voiceBusy };
  let markEnded = () => {};
  const ended = new Promise<void>((r) => (markEnded = r));
  const s: ListenSession = {
    guildId: input.guildId,
    voiceChannelId: input.voiceChannelId,
    textChannelId: input.textChannelId,
    voice,
    source,
    loc: gs.locale,
    index: 0,
    chapterEndsAt: Date.now(),
    pausedAt: null,
    checkpoints: gs.checkpoints && source.lessonIds.length > 0,
    speak: gs.speak && (await ttsAvailable()),
    startedBy: input.startedBy,
    panel: null,
    jumpTo: null,
    stopped: false,
    finished: false,
    checkpoint: null,
    aloneSince: null,
    watch: setInterval(() => {
      // Leave when the channel has been empty for a minute.
      if (humansIn(s).length) s.aloneSince = null;
      else if (s.aloneSince === null) s.aloneSince = Date.now();
      else if (Date.now() - s.aloneSince > 60_000) stop(s);
    }, 15_000),
    offVoice: () => {},
    over: false,
    ended,
    markEnded,
  };
  // Kicked or disconnected: stop, rather than "play" the rest into nothing.
  s.offVoice = voice.onDestroy(() => stop(s));
  sessions.set(input.guildId, s);
  try {
    if (input.interaction) {
      if (input.interaction.deferred || input.interaction.replied) await input.interaction.editReply(v2edit(panel(s)));
      else await input.interaction.reply(v2(panel(s)));
      s.panel = await input.interaction.fetchReply();
    } else {
      const channel = await getClient()?.channels.fetch(input.textChannelId);
      if (channel?.isSendable()) s.panel = await channel.send(v2(panel(s)));
    }
  } catch (err) {
    recordError("listen panel post", err);
  }
  logEvent("listen_start", { guildId: input.guildId, detail: { source: source.key } });
  void run(s).catch((err) => {
    recordError("listen loop", err);
    void end(s);
  });
  return { ok: true };
}

// ---------- interactions ----------

const memberVoice = (i: ChatInputCommandInteraction | ButtonInteraction) => (i.member as GuildMember | null)?.voice?.channel ?? null;

/** /listen source */
export async function onListenCommand(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!ctx.guildId) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.guildOnly))], { ephemeral: true }));
  const vc = memberVoice(i);
  if (!vc) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.needVoice))], { ephemeral: true }));
  const key = i.options.getString("source", true);
  await i.deferReply();
  const res = await startListen({ guildId: ctx.guildId, voiceChannelId: vc.id, textChannelId: i.channelId, sourceKey: key, startedBy: ctx.me.name, interaction: i });
  if (!res.ok) await i.editReply(v2edit([card(COLOR.pink).addTextDisplayComponents(text(res.error))]));
}

/** "Listen in voice" button of /lesson. */
export async function listenFromButton(i: ButtonInteraction, ctx: Ctx, sourceKey: string) {
  const { c } = ctx;
  if (!ctx.guildId) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.guildOnly))], { ephemeral: true }));
  const vc = memberVoice(i);
  if (!vc) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.needVoice))], { ephemeral: true }));
  await i.deferReply();
  const res = await startListen({ guildId: ctx.guildId, voiceChannelId: vc.id, textChannelId: i.channelId, sourceKey, startedBy: ctx.me.name, interaction: i });
  if (!res.ok) await i.editReply(v2edit([card(COLOR.pink).addTextDisplayComponents(text(res.error))]));
}

export async function onListenButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, guildId, token, value] = args;
  const s = sessions.get(guildId!);
  const { c } = ctx;
  if (!s) return i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(c.listen.stopped))], { ephemeral: true }));

  if (action === "ans") {
    const cp = s.checkpoint;
    if (!cp || cp.token !== token) return i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(c.battle.notNow))], { ephemeral: true }));
    if (cp.answers.has(ctx.me.discordId)) return i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(c.battle.already))], { ephemeral: true }));
    const q = db.select().from(schema.question).where(eq(schema.question.id, cp.questionId)).get();
    const v = q?.data.type === "tf" ? Number(value) === 1 : Number(value);
    cp.answers.set(ctx.me.discordId, v);
    const listeners = humansIn(s).map((m) => m.id);
    if (listeners.length && listeners.every((id) => cp.answers.has(id))) cp.done();
    const mark = q?.data.type === "tf" ? (v ? `✅ ${c.common.true}` : `❌ ${c.common.false}`) : `${ANSWER_MARK[Number(value)]} **${LETTERS[Number(value)]}**`;
    return i.reply(v2([card(COLOR.primary).addTextDisplayComponents(text(c.battle.lockedIn(mark)))], { ephemeral: true }));
  }

  // Controls: people in the channel, or server managers.
  const inChannel = (i.member as GuildMember | null)?.voice?.channelId === s.voiceChannelId;
  if (!inChannel && !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
    return i.reply(v2([card(COLOR.muted).addTextDisplayComponents(text(c.common.needVoice))], { ephemeral: true }));

  switch (action) {
    case "pause":
      if (!s.pausedAt && !s.checkpoint) {
        s.pausedAt = Date.now();
        s.voice.pause();
      }
      break;
    case "resume":
      if (s.pausedAt) {
        s.chapterEndsAt += Date.now() - s.pausedAt;
        s.pausedAt = null;
        s.voice.resume();
      }
      break;
    case "next":
      if (s.index + 1 < s.source.chapters.length) {
        s.jumpTo = s.index + 1;
        s.checkpoint?.done();
        s.voice.stop();
      }
      break;
    case "prev":
      s.jumpTo = Math.max(0, s.index - (Date.now() - (s.chapterEndsAt - s.source.chapters[s.index]!.durationMs) < 5_000 ? 1 : 0));
      s.checkpoint?.done();
      s.voice.stop();
      break;
    case "stop":
      stop(s);
      break;
    case "cp":
      s.checkpoints = !s.checkpoints && s.source.lessonIds.length > 0;
      break;
  }
  await i.deferUpdate();
  if (action !== "stop") void updatePanel(s);
}

