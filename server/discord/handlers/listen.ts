// Listening together: the bot joins a voice channel and plays a luisterles (lesson audio) or a
// weekly episode, chapter by chapter, with a control panel message. With checkpoints on, a
// quick question from the same lessons follows each chapter (read aloud when TTS is
// available); linked students who answer it right earn XP.
import {
  ActionRowBuilder,
  ButtonBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Message,
  type StringSelectMenuInteraction,
  type VoiceBasedChannel,
} from "discord.js";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db";
import type { QuestionData } from "../../db/schema";
import { chapterPath } from "../../ai/audio";
import { episodeChapterPath } from "../../ai/episodes";
import { shuffle } from "../../lib/answers";
import { award } from "../../routes/learn";
import { people } from "../avatars";
import { getClient } from "../client";
import type { Ctx } from "../context";
import { emo } from "../emoji";
import { guildSettings, lessonsInScope, readersInScope } from "../guilds";
import { copy, type Copy, type Loc } from "../i18n";
import { linkedUsers } from "../identity";
import { logEvent, recordError } from "../events";
import { listenEndScene, nowPlayingScene, questionScene, revealScene, type Person, type Scene } from "../scenes";
import { capOptions, shapesFor } from "../shapes";
import { GuildVoice } from "../voice/guild-voice";
import { speech, ttsAvailable } from "../voice/tts";
import { setVoiceStatus } from "../voice-status";
import { ButtonStyle, button, cid, clip, editKeep, line, linkButton, md, note, quoteBlock, relTime, row, sceneEdit, sceneMessage, siteUrl } from "../ui";
import { failPrivately } from "./deliver";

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
  /** What the cover tile shows: the lesson code or "Week N". */
  cover: string;
  /** The title shown in the picture. */
  name: string;
  chapters: ListenChapter[];
  lessonIds: string[];
  sitePath: string;
}

interface Checkpoint {
  token: string;
  questionId: string;
  message: Message | null;
  /** Each player's pick: the place of the option they clicked (see checkpointOptions). */
  answers: Map<string, number>;
  /** Display names and the ephemeral "locked in" replies, to show each player's result at the reveal. */
  names: Map<string, string>;
  replies: Map<string, ButtonInteraction>;
  done: () => void;
  /** Time is up: later clicks are refused, so the reveal grades and draws exactly what it counted. */
  closed: boolean;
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
  /** The panel's current picture, kept for text-only edits. */
  scene: Scene | null;
  /** Who was in the call at the last render, and when that was. */
  listenerSig: string;
  renderedAt: number;
  rendering: Promise<void>;
  renderQueued: boolean;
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
      cover: lesson.code,
      name: lesson.title,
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
      cover: c.common.week(week),
      name: ep.title || reader.title,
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
      out.push({ name: clip(`${c.listen.episode(r.title, e.week)}${e.title ? ` · ${e.title}` : ""}`, 100), value: `e:${e.readerId}:${e.week}` });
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
    for (const l of lessons) if (withAudio.has(l.id)) out.push({ name: clip(`${l.code} · ${l.title}`, 100), value: `l:${l.id}` });
  }
  const q = search.trim().toLowerCase();
  return (q ? out.filter((o) => o.name.toLowerCase().includes(q)) : out).slice(0, limit);
}

// ---------- panel ----------

/** The jump menu: the parts ("Deel N", or "N · title" when they have one), a window of 25 around the current one. */
export function jumpRow(guildId: string, chapters: { n: number; title: string }[], index: number, c: Copy) {
  const start = Math.max(0, Math.min(index - 12, chapters.length - 25));
  const options = chapters.slice(start, start + 25).map((ch, k) =>
    new StringSelectMenuOptionBuilder().setLabel(clip(c.listen.part(ch.n, ch.title), 100)).setValue(String(start + k)),
  );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder().setCustomId(cid("listen", "jump", guildId)).setPlaceholder(c.listen.jumpPlaceholder).addOptions(options),
  );
}

const iconButton = (id: string, name: Parameters<typeof emo.btn>[0], style: ButtonStyle, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setEmoji(emo.btn(name)).setStyle(style).setDisabled(disabled);

/** What the live panel needs, apart from the session itself (so it can be built in tests). */
export interface PanelState {
  guildId: string;
  voiceChannelId: string;
  sitePath: string;
  hasLessons: boolean;
  chapters: { n: number; title: string }[];
  index: number;
  endsAt: number;
  paused: boolean;
  checkpointActive: boolean;
  checkpointsOn: boolean;
}

/** The text line and controls under the now-playing picture. */
export function panelView(p: PanelState, c: Copy) {
  const status = p.checkpointActive ? c.listen.checkpointRunning : p.paused ? c.listen.paused : c.listen.partEnds(p.index + 1, relTime(p.endsAt));
  return {
    blocks: [line(`<#${p.voiceChannelId}>`, status)],
    rows: [
      row(
        iconButton(cid("listen", "prev", p.guildId), "prev", ButtonStyle.Secondary, p.index === 0),
        p.paused ? iconButton(cid("listen", "resume", p.guildId), "play", ButtonStyle.Primary) : iconButton(cid("listen", "pause", p.guildId), "pause", ButtonStyle.Primary),
        iconButton(cid("listen", "next", p.guildId), "next", ButtonStyle.Secondary, p.index + 1 >= p.chapters.length),
        iconButton(cid("listen", "stop", p.guildId), "stop", ButtonStyle.Danger),
      ),
      row(
        button(cid("listen", "cp", p.guildId), c.listen.checkpoints(p.checkpointsOn), p.checkpointsOn ? ButtonStyle.Success : ButtonStyle.Secondary, { emoji: emo.btn("brain"), disabled: !p.hasLessons }),
        linkButton(siteUrl(p.sitePath), c.listen.readAlong),
      ),
      jumpRow(p.guildId, p.chapters, p.index, c) as unknown as ActionRowBuilder<never>,
    ] as ReturnType<typeof row>[],
  };
}

const panelState = (s: ListenSession): PanelState => ({
  guildId: s.guildId,
  voiceChannelId: s.voiceChannelId,
  sitePath: s.source.sitePath,
  hasLessons: s.source.lessonIds.length > 0,
  chapters: s.source.chapters,
  index: s.index,
  endsAt: s.chapterEndsAt,
  paused: s.pausedAt !== null,
  checkpointActive: s.checkpoint !== null,
  checkpointsOn: s.checkpoints,
});

const listenersOf = (s: ListenSession) => humansIn(s).map((m) => ({ id: `discord:${m.id}`, name: m.displayName }));
const signature = (list: { id: string }[]) => list.map((x) => x.id).sort().join(",");

async function renderPanel(s: ListenSession) {
  if (!s.panel) return;
  const c = copy(s.loc);
  if (s.over || s.stopped || s.finished) {
    const rows = [
      row(button(cid("listen", "start", s.source.key), c.listen.again, ButtonStyle.Secondary, { emoji: emo.btn("play") }), linkButton(siteUrl(s.source.sitePath), c.listen.onSite)),
    ];
    if (s.finished) {
      const scene = await listenEndScene({ cover: s.source.cover, title: s.source.name, parts: s.source.chapters.length }, s.loc);
      s.scene = scene;
      await s.panel.edit(sceneEdit({ scene, blocks: [line(`<#${s.voiceChannelId}>`, c.listen.finished)], rows }));
    } else {
      s.scene = null;
      await s.panel.edit(sceneEdit({ scene: null, blocks: [`${emo.txt("listen")} **${md(s.source.title)}**\n${c.listen.stopped}`], rows }));
    }
    return;
  }
  const list = listenersOf(s);
  const listeners = await people(list);
  s.listenerSig = signature(list);
  s.renderedAt = Date.now();
  const scene = await nowPlayingScene(
    { cover: s.source.cover, title: s.source.name, part: s.index + 1, parts: s.source.chapters.length, listeners, paused: s.pausedAt !== null, checkpoint: s.checkpoint !== null },
    s.loc,
  );
  s.scene = scene;
  await s.panel.edit(sceneEdit({ scene, ...panelView(panelState(s), c) }));
}

/** Text and buttons only (keeps the picture). */
async function renderText(s: ListenSession) {
  if (!s.panel) return;
  if (!s.scene || s.over || s.stopped || s.finished) return renderPanel(s);
  const panel = s.panel;
  await editKeep((p) => panel.edit(p), s.scene, panelView(panelState(s), copy(s.loc)));
}

/** Re-render the panel. Renders are queued one at a time and coalesced; `textOnly` keeps the picture. */
function updatePanel(s: ListenSession, textOnly = false): Promise<void> {
  if (s.renderQueued && !textOnly) return s.rendering;
  s.renderQueued = !textOnly;
  s.rendering = s.rendering.then(async () => {
    if (!textOnly) s.renderQueued = false;
    try {
      await (textOnly ? renderText(s) : renderPanel(s));
    } catch (err) {
      recordError("listen panel edit", err);
    }
  });
  return s.rendering;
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

type CheckpointData = Extract<QuestionData, { type: "mc" | "tf" }>;

/**
 * The options as shown (at most six, the right one always among them; true/false: Waar, Niet
 * waar), the place of the right one, and the value each one's button sends.
 */
export function checkpointOptions(d: CheckpointData, c: Copy) {
  if (d.type === "tf") return { options: [c.common.true, c.common.false], right: d.answer ? 0 : 1, shapes: shapesFor("tf", 2), values: [1, 0] };
  const { options, index } = capOptions(d.options, d.answer);
  return { options, right: index.indexOf(d.answer), shapes: shapesFor("mc", options.length), values: options.map((_, i) => i) };
}

/** The checkpoint question: gold picture, shape buttons and "Sluit <t:R>". */
export async function checkpointView(o: { guildId: string; token: string; q: { prompt: string; data: QuestionData }; endsAt: number; loc: Loc }) {
  const c = copy(o.loc);
  const d = o.q.data as CheckpointData;
  const opts = checkpointOptions(d, c);
  const scene = await questionScene({ theme: "checkpoint", title: c.listen.checkpoint, chips: [], prompt: o.q.prompt, kind: "choice", options: opts.options, shapes: opts.shapes }, o.loc);
  const buttons = opts.options.map((label, i) => button(cid("listen", "ans", o.guildId, o.token, opts.values[i]!), clip(label, 60), ButtonStyle.Secondary, { emoji: emo.shapeBtn(opts.shapes[i]!) }));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(row(...buttons.slice(i, i + 5)));
  return { scene, blocks: [line(c.listen.checkpointIntro(CHECKPOINT_SECONDS), c.daily.closes(relTime(o.endsAt)))], rows };
}

async function runCheckpoint(s: ListenSession) {
  const q = pickCheckpointQuestion(s);
  if (!q || (q.data.type !== "mc" && q.data.type !== "tf")) return;
  const c = copy(s.loc);
  const token = Date.now().toString(36);
  const cp: Checkpoint = { token, questionId: q.id, message: null, answers: new Map(), names: new Map(), replies: new Map(), done: () => {}, closed: false };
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
  const opts = checkpointOptions(d, c);
  try {
    const view = await checkpointView({ guildId: s.guildId, token, q, endsAt, loc: s.loc });
    const channel = await getClient()?.channels.fetch(s.textChannelId);
    if (channel?.isSendable()) cp.message = await channel.send(sceneMessage(view));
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
    const said = `${q.prompt} ${d.type === "mc" ? opts.options.map((o, i) => `${["A", "B", "C", "D", "E", "F"][i]}: ${o}.`).join(" ") : ""}`;
    void speech(said, s.loc)
      .then((spoken) => {
        if (spoken && s.checkpoint === cp && !s.stopped) s.voice.mp3(spoken);
      })
      .catch((err) => recordError("checkpoint speech", err));
  }
  await waited;
  cp.closed = true;
  s.voice.stop();
  // Reveal and award, all from one snapshot of the answers.
  const entries = [...cp.answers];
  const correctIds = entries.filter(([, at]) => at === opts.right).map(([id]) => id);
  const links = linkedUsers(correctIds);
  for (const uid of links.values()) await award(uid, CHECKPOINT_XP, "discord_checkpoint").catch(() => {});
  const everyone = await people(entries.map(([id]) => ({ id: `discord:${id}`, name: cp.names.get(id) ?? "" })));
  const picks: Person[][] = opts.options.map(() => []);
  entries.forEach(([, at], k) => picks[at]?.push(everyone[k]!));
  try {
    const scene = await revealScene(
      { theme: "checkpoint", title: c.listen.checkpoint, chips: [], prompt: q.prompt, options: opts.options, shapes: opts.shapes, correct: [opts.right], picks, summary: c.listen.cpAnswers(correctIds.length, entries.length) },
      s.loc,
    );
    await cp.message.edit(sceneEdit({ scene, blocks: d.explanation ? [quoteBlock(d.explanation)] : [] }));
  } catch (err) {
    recordError("checkpoint reveal", err);
  }
  // Each player's own result replaces their "locked in" note.
  const right = `${emo.shapeTxt(opts.shapes[opts.right]!)} ${md(opts.options[opts.right] ?? "")}`;
  for (const [id, reply] of cp.replies) {
    const ok = correctIds.includes(id);
    void reply.editReply({ content: note(ok ? "correct" : "wrong", `**${ok ? c.quiz.correct : c.quiz.wrong}**\n${c.quiz.answerWas(right)}`).content }).catch(() => {});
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
    scene: null,
    listenerSig: "",
    renderedAt: 0,
    rendering: Promise.resolve(),
    renderQueued: false,
    aloneSince: null,
    watch: setInterval(() => {
      // Leave when the channel has been empty for a minute.
      if (humansIn(s).length) s.aloneSince = null;
      else if (s.aloneSince === null) s.aloneSince = Date.now();
      else if (Date.now() - s.aloneSince > 60_000) stop(s);
      // New faces in the picture, at most every 10 seconds.
      if (!s.over && Date.now() - s.renderedAt >= 10_000 && signature(listenersOf(s)) !== s.listenerSig) void updatePanel(s);
    }, 10_000),
    offVoice: () => {},
    over: false,
    ended,
    markEnded,
  };
  // Kicked or disconnected: stop, rather than "play" the rest into nothing.
  s.offVoice = voice.onDestroy(() => stop(s));
  sessions.set(input.guildId, s);
  try {
    const list = listenersOf(s);
    s.listenerSig = signature(list);
    s.renderedAt = Date.now();
    s.scene = await nowPlayingScene(
      { cover: source.cover, title: source.name, part: 1, parts: source.chapters.length, listeners: await people(list), paused: false, checkpoint: false },
      s.loc,
    );
    const body = { scene: s.scene, ...panelView(panelState(s), c) };
    if (input.interaction) {
      if (input.interaction.deferred || input.interaction.replied) await input.interaction.editReply(sceneEdit(body));
      else await input.interaction.reply(sceneMessage(body));
      s.panel = await input.interaction.fetchReply();
    } else {
      const channel = await getClient()?.channels.fetch(input.textChannelId);
      if (channel?.isSendable()) s.panel = await channel.send(sceneMessage(body));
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
  if (!ctx.guildId) return i.reply(note("wrong", c.common.guildOnly, { ephemeral: true }));
  const vc = memberVoice(i);
  if (!vc) return i.reply(note("wrong", c.common.needVoice, { ephemeral: true }));
  const key = i.options.getString("source", true);
  await i.deferReply();
  const res = await startListen({ guildId: ctx.guildId, voiceChannelId: vc.id, textChannelId: i.channelId, sourceKey: key, startedBy: ctx.me.name, interaction: i });
  if (!res.ok) await failPrivately(i, res.error);
}

/** "Listen in voice" button of /lesson. */
export async function listenFromButton(i: ButtonInteraction, ctx: Ctx, sourceKey: string) {
  const { c } = ctx;
  if (!ctx.guildId) return i.reply(note("wrong", c.common.guildOnly, { ephemeral: true }));
  const vc = memberVoice(i);
  if (!vc) return i.reply(note("wrong", c.common.needVoice, { ephemeral: true }));
  await i.deferReply();
  const res = await startListen({ guildId: ctx.guildId, voiceChannelId: vc.id, textChannelId: i.channelId, sourceKey, startedBy: ctx.me.name, interaction: i });
  if (!res.ok) await failPrivately(i, res.error);
}

/** People in the channel, or server managers, may steer the player. */
function mayControl(i: ButtonInteraction | StringSelectMenuInteraction, s: ListenSession) {
  const inChannel = (i.member as GuildMember | null)?.voice?.channelId === s.voiceChannelId;
  return inChannel || !!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
}

export async function onListenButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, guildId, token, value] = args;
  const s = sessions.get(guildId!);
  const { c } = ctx;
  if (!s) return i.reply(note("timer", c.listen.stopped, { ephemeral: true }));

  if (action === "ans") {
    const cp = s.checkpoint;
    if (!cp || cp.token !== token || cp.closed) return i.reply(note("timer", c.battle.notNow, { ephemeral: true }));
    if (cp.answers.has(ctx.me.discordId)) return i.reply(note("timer", c.battle.already, { ephemeral: true }));
    const q = db.select().from(schema.question).where(eq(schema.question.id, cp.questionId)).get();
    if (!q || (q.data.type !== "tf" && q.data.type !== "mc")) return i.deferUpdate();
    // Kept as the place of the option: the reveal grades and draws by place.
    const o = checkpointOptions(q.data, copy(s.loc));
    const at = o.values.indexOf(Number(value));
    cp.answers.set(ctx.me.discordId, at);
    cp.names.set(ctx.me.discordId, ctx.me.name);
    const listeners = humansIn(s).map((m) => m.id);
    if (listeners.length && listeners.every((id) => cp.answers.has(id))) cp.done();
    const mark = `${emo.shapeTxt(o.shapes[at]!)} ${md(clip(o.options[at] ?? "", 60))}`;
    cp.replies.set(ctx.me.discordId, i);
    return i.reply(note("target", c.battle.lockedIn(mark), { ephemeral: true }));
  }

  if (!mayControl(i, s)) return i.reply(note("wrong", c.common.needVoice, { ephemeral: true }));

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
  if (action === "cp") void updatePanel(s, true);
  else if (action === "pause" || action === "resume") void updatePanel(s);
}

/** The "Jump to a part…" select. */
export async function onListenJump(i: StringSelectMenuInteraction, ctx: Ctx, args: string[]) {
  const s = sessions.get(args[1]!);
  const { c } = ctx;
  if (!s) return i.reply(note("timer", c.listen.stopped, { ephemeral: true }));
  if (!mayControl(i, s)) return i.reply(note("wrong", c.common.needVoice, { ephemeral: true }));
  const to = Number(i.values[0]);
  await i.deferUpdate();
  // The current part: nothing to do. Otherwise the run loop picks it up and re-renders.
  if (!Number.isInteger(to) || to < 0 || to >= s.source.chapters.length || to === s.index) return;
  s.jumpTo = to;
  s.checkpoint?.done();
  s.voice.stop();
}
