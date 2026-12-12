// Quiz battles in Discord: one live "board" message that is edited in place (lobby →
// countdown → question → reveal → podium), answer buttons, and — when the host is in a voice
// channel — the bot joins to play sound effects and read the questions aloud. The room lives
// in the shared battle engine (server/live/battle.ts), so the site can join with the code and
// the Activity (game window in the call) can join the same room.
import {
  AttachmentBuilder,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Message,
} from "discord.js";
import {
  createRoom,
  endRoom,
  getRoom,
  joinRoom,
  observeRoom,
  roomPlayers,
  roomQuestion,
  startRoom,
  submitAnswer,
  type BattleEvent,
  type Participant,
} from "../../live/battle";
import { COUNT_MAX, COUNT_MIN, DISCORD_DEFAULT_SECONDS, QUESTION_SECONDS, type BattleSettings } from "../../../shared/battle";
import { mp3Info } from "../../lib/audio-codec";
import type { Ctx } from "../context";
import { guildSettings, lessonsInScope, scopedLesson } from "../guilds";
import { copy, type Copy, type Loc } from "../i18n";
import { logEvent, recordError } from "../events";
import { PodiumCard, renderCard } from "../cards";
import { GuildVoice } from "../voice/guild-voice";
import { speech, ttsAvailable } from "../voice/tts";
import { readingMs } from "../voice/reading";
import { ANSWER_MARK, ButtonStyle, COLOR, LETTERS, bar, button, card, cid, clip, gallery, linkButton, md, relTime, row, sep, siteUrl, text, v2, v2edit } from "../ui";
import { setVoiceStatus } from "../voice-status";
import { getClient } from "../client";

/** Pause after a reveal before the next question (the board shows a countdown). */
const AUTO_ADVANCE_MS = 8_000;
/** Interaction tokens live 15 minutes; after that the board is edited with the bot token. */
const TOKEN_MS = 14 * 60_000;
const MIN_EDIT_GAP_MS = 1_200;

interface BoardState {
  room?: BattleEvent & { state: string; players: { id: string; name: string; score: number; rank: number }[]; total: number; index: number; settings: BattleSettings };
  countdown?: { endsAt: number };
  question?: { index: number; total: number; question: { prompt: string; type: string; options?: string[] }; endsAt: number; doubled: boolean };
  progress?: { answered: number; total: number };
  reveal?: { index: number; correctAnswer: unknown; explanation: string; counts: Record<string, number>; ranking: { name: string; score: number }[] };
  end?: { ranking: { id: string; name: string; score: number; rank: number }[] };
  closed?: boolean;
  nextAt?: number;
}

interface DiscordBattle {
  code: string;
  guildId: string;
  channelId: string;
  message: Message | null;
  interaction: ChatInputCommandInteraction | ButtonInteraction | null;
  createdAt: number;
  hostDiscordId: string | null;
  hostName: string;
  loc: Loc;
  title: string;
  lessonIds: string[];
  count: number;
  seconds: BattleSettings["questionSeconds"];
  voiceChannelId: string | null;
  voice: GuildVoice | null;
  offVoice: () => void;
  speak: boolean;
  board: BoardState;
  lastEdit: number;
  editTimer: ReturnType<typeof setTimeout> | null;
  editing: Promise<unknown> | null;
  hurryTimers: ReturnType<typeof setTimeout>[];
  unsubscribe: () => void;
  spoken: Map<number, Promise<string | null>>;
  /** Length of each spoken question (null: no speech for it). */
  spokenMs: Map<number, number | null>;
  podium: AttachmentBuilder | null;
}

const battles = new Map<string, DiscordBattle>();
/** Last finished battle per channel, for "another battle". */
const lastConfig = new Map<string, { lessonIds: string[]; count: number; seconds: BattleSettings["questionSeconds"]; at: number }>();


/** The live Discord battle whose voice (or text) channel this is: the Activity joins it. */
export function battleForChannel(channelId: string) {
  for (const b of battles.values()) if (b.voiceChannelId === channelId || b.channelId === channelId) return getRoom(b.code) ? b.code : null;
  return null;
}

export const liveBattles = () =>
  [...battles.values()].map((b) => ({
    code: b.code,
    guildId: b.guildId,
    channelId: b.channelId,
    voiceChannelId: b.voiceChannelId,
    title: b.title,
    state: getRoom(b.code)?.state() ?? "ended",
    players: roomPlayers(b.code).length,
    hostName: b.hostName,
  }));

// ---------- rendering ----------

const rankEmoji = (rank: number) => (["🥇", "🥈", "🥉"][rank - 1] ?? `\`${String(rank).padStart(2, " ")}\``);

function standings(c: Copy, ranking: { name: string; score: number }[], max = 5) {
  if (!ranking.length) return `-# ${c.battle.noPlayers}`;
  return ranking
    .slice(0, max)
    .map((p, i) => `${rankEmoji(i + 1)} **${md(clip(p.name, 32))}** · ${c.battle.points(p.score)}`)
    .join("\n");
}

function header(b: DiscordBattle, c: Copy) {
  const settings = b.voice && b.speak ? c.battle.settingsRead(b.count, b.seconds) : c.battle.settings(b.count, b.seconds);
  return `## ⚔️ ${c.battle.title}\n**${md(b.title)}** · ${settings}`;
}

/** Host (or Manage Server) only; it stays on the board for the whole game. */
const stopButton = (b: DiscordBattle, c: Copy) => button(cid("battle", "stop", b.code), c.battle.stop, ButtonStyle.Danger, { emoji: "⏹️" });

function controls(b: DiscordBattle, c: Copy, state: string) {
  const items = [];
  if (state === "lobby") {
    items.push(button(cid("battle", "join", b.code), c.battle.join, ButtonStyle.Primary, { emoji: "🙋" }));
    items.push(button(cid("battle", "start", b.code), c.battle.start, ButtonStyle.Success, { emoji: "▶️" }));
  }
  if (b.voiceChannelId) items.push(button(cid("battle", "activity", b.code), c.battle.openActivity, ButtonStyle.Secondary, { emoji: "🎮" }));
  items.push(stopButton(b, c));
  return row(...items.slice(0, 5));
}

function answerButtons(b: DiscordBattle, q: NonNullable<BoardState["question"]>, c: Copy, disabled = false) {
  if (q.question.type === "tf")
    return row(
      button(cid("battle", "ans", b.code, q.index, 1), c.common.true, ButtonStyle.Success, { emoji: "✅", disabled }),
      button(cid("battle", "ans", b.code, q.index, 0), c.common.false, ButtonStyle.Danger, { emoji: "❌", disabled }),
    );
  const opts = (q.question.options ?? []).slice(0, 5);
  return row(...opts.map((o, i) => button(cid("battle", "ans", b.code, q.index, i), `${LETTERS[i]}. ${clip(o, 60)}`, ButtonStyle.Secondary, { emoji: ANSWER_MARK[i], disabled })));
}

const optionLines = (q: NonNullable<BoardState["question"]>, c: Copy) =>
  q.question.type === "tf" ? `✅ ${c.common.true}   ❌ ${c.common.false}` : (q.question.options ?? []).map((o, i) => `${ANSWER_MARK[i]} **${LETTERS[i]}** ${md(o)}`).join("\n");

function render(b: DiscordBattle) {
  const c = copy(b.loc);
  const st = b.board;
  const room = st.room;
  const players = room?.players ?? [];
  if (st.closed) {
    return [card(COLOR.muted).addTextDisplayComponents(text(`${header(b, c)}\n\n${c.battle.closed}`))];
  }
  if (st.end) {
    const box = card(COLOR.gold).addTextDisplayComponents(text(`${header(b, c)}\n### 🏆 ${c.battle.final}`));
    if (b.podium) box.addMediaGalleryComponents(gallery("attachment://podium.png"));
    box.addTextDisplayComponents(text(standings(c, st.end.ranking, 10)));
    box.addSeparatorComponents(sep()).addTextDisplayComponents(text(`-# ${c.battle.xpNote}`));
    box.addActionRowComponents(row(button(cid("battle", "again", b.channelId), c.battle.again, ButtonStyle.Primary, { emoji: "🔁" }), linkButton(siteUrl("/battle"), c.common.openSite)));
    return [box];
  }
  const state = room?.state ?? "lobby";
  if (state === "lobby" || state === "countdown") {
    const lines = [header(b, c), "", state === "countdown" && st.countdown ? `### ⏳ ${c.battle.startsIn(relTime(st.countdown.endsAt))}` : c.battle.lobby];
    const box = card(COLOR.primary).addTextDisplayComponents(text(lines.join("\n")));
    box.addSeparatorComponents(sep());
    box.addTextDisplayComponents(
      text(`**${c.battle.players(players.length)}**\n${players.length ? players.slice(0, 40).map((p) => md(clip(p.name, 24))).join(" · ") : `-# ${c.battle.noPlayers}`}`),
    );
    box.addSeparatorComponents(sep());
    const foot = [c.battle.code(b.code)];
    if (b.voiceChannelId) foot.push(c.battle.voice(`<#${b.voiceChannelId}>`));
    box.addTextDisplayComponents(text(`-# ${foot.join("\n-# ")}`));
    box.addActionRowComponents(controls(b, c, state));
    if (state === "lobby") box.addActionRowComponents(row(linkButton(siteUrl(`/battle/${b.code}`), c.common.openSite)));
    return [box];
  }
  const q = st.question;
  if (!q) return [card(COLOR.primary).addTextDisplayComponents(text(header(b, c)))];
  const revealed = state === "reveal" && st.reveal?.index === q.index ? st.reveal : null;
  const head = `-# ${c.battle.question(q.index + 1, q.total)}${q.doubled ? ` · ${c.battle.doubled}` : ""}`;
  if (!revealed) {
    const answered = st.progress?.answered ?? 0;
    const box = card(q.doubled ? COLOR.gold : COLOR.primary)
      .addTextDisplayComponents(text(`${head} · ⏱️ ${c.battle.endsIn(relTime(q.endsAt))}`))
      .addTextDisplayComponents(text(`## ${md(q.question.prompt)}`))
      .addTextDisplayComponents(text(optionLines(q, c)))
      .addActionRowComponents(answerButtons(b, q, c))
      .addSeparatorComponents(sep())
      .addTextDisplayComponents(text(`-# ${bar(answered, Math.max(1, players.length), 12)} ${c.battle.answered(answered, players.length)}`))
      .addActionRowComponents(row(stopButton(b, c)));
    return [box];
  }
  // Reveal: the right answer, how many picked what, the standings.
  const correct = revealed.correctAnswer;
  const counts = revealed.counts;
  let lines: string;
  if (q.question.type === "tf") {
    lines = [true, false]
      .map((v) => `${v === correct ? "✅" : "▫️"} ${v ? c.common.true : c.common.false} · **${counts[JSON.stringify(v)] ?? 0}**`)
      .join("\n");
  } else {
    lines = (q.question.options ?? [])
      .map((o, i) => `${i === correct ? "✅" : ANSWER_MARK[i]} **${LETTERS[i]}** ${md(o)} · **${counts[JSON.stringify(i)] ?? 0}**`)
      .join("\n");
  }
  const right = counts[JSON.stringify(correct)] ?? 0;
  const box = card(COLOR.mint)
    .addTextDisplayComponents(text(head))
    .addTextDisplayComponents(text(`### ${md(q.question.prompt)}`))
    .addTextDisplayComponents(text(lines))
    .addTextDisplayComponents(text(right ? `-# ${c.battle.gotIt(right)}` : `-# ${c.battle.nobody}`));
  if (revealed.explanation) box.addTextDisplayComponents(text(`> ${md(clip(revealed.explanation, 600))}`));
  box.addSeparatorComponents(sep()).addTextDisplayComponents(text(`**${c.battle.ranking}**\n${standings(c, revealed.ranking)}`));
  if (st.nextAt && q.index + 1 < q.total) box.addTextDisplayComponents(text(`-# ${c.battle.nextIn(relTime(st.nextAt))}`));
  box.addActionRowComponents(row(stopButton(b, c)));
  return [box];
}

// ---------- editing the board ----------

async function pushEdit(b: DiscordBattle) {
  b.editTimer = null;
  b.lastEdit = Date.now();
  const files = b.board.end && b.podium ? [b.podium] : undefined;
  const body = v2edit(render(b), files);
  try {
    if (b.interaction && Date.now() - b.createdAt < TOKEN_MS) await b.interaction.editReply(body);
    else if (b.message) await b.message.edit(body);
  } catch (err) {
    recordError("battle board edit", err);
  }
}

/** Coalesce edits: at most one per MIN_EDIT_GAP_MS (Discord rate-limits message edits). */
function scheduleEdit(b: DiscordBattle, urgent = false) {
  if (b.editTimer) {
    if (!urgent) return;
    clearTimeout(b.editTimer);
  }
  const wait = Math.max(0, MIN_EDIT_GAP_MS - (Date.now() - b.lastEdit));
  b.editTimer = setTimeout(() => {
    b.editing = (b.editing ?? Promise.resolve()).then(() => pushEdit(b)).catch((err) => recordError("battle board edit", err));
  }, urgent ? Math.min(wait, 400) : wait);
}

// ---------- voice ----------

function spokenText(b: DiscordBattle, index: number) {
  const q = roomQuestion(b.code, index);
  if (!q) return null;
  const c = copy(b.loc);
  const d = q.data;
  const opts = d.type === "mc" ? ` ${d.options.map((o, i) => `${LETTERS[i]}: ${o}.`).join(" ")}` : d.type === "tf" ? ` ${c.common.true}, ${c.common.false}?` : "";
  return c.battle.spoken(index + 1, q.prompt) + opts;
}

/** Synthesize every question while the lobby fills up (cached on disk), and measure it. */
function prepareSpeech(b: DiscordBattle) {
  const total = getRoom(b.code)?.snapshot().total as number | undefined;
  for (let i = 0; i < (total ?? 0); i++) {
    const t = spokenText(b, i);
    if (!t) continue;
    const job = speech(t, b.loc).catch((err) => (recordError("battle speech", err), null));
    b.spoken.set(i, job);
    void job.then(async (path) => {
      if (!path) return void b.spokenMs.set(i, null);
      try {
        b.spokenMs.set(i, mp3Info(new Uint8Array(await Bun.file(path).arrayBuffer())).durationMs);
      } catch {
        /* not measurable: the estimate stays */
      }
    });
  }
}

/** Extra time for a question the bot reads aloud in the call: the answer time starts after it. */
function readingFor(b: DiscordBattle, index: number) {
  if (!b.voice || !b.speak) return 0;
  const t = spokenText(b, index);
  return t ? readingMs(b.spokenMs.get(index), t) : 0;
}

function onVoiceEvent(b: DiscordBattle, msg: BattleEvent) {
  const v = b.voice;
  if (!v) return;
  if (msg.t === "countdown") {
    v.sfx("go", "now");
    const endsAt = Number(msg.endsAt);
    for (let s = 3; s >= 1; s--) {
      const at = endsAt - s * 1000 - Date.now();
      if (at > 0) b.hurryTimers.push(setTimeout(() => v.sfx(s === 1 ? "tock" : "tick", "now"), at));
    }
  } else if (msg.t === "question") {
    for (const t of b.hurryTimers.splice(0)) clearTimeout(t);
    const index = Number(msg.index);
    v.sfx("question", "now");
    const spoken = b.speak ? b.spoken.get(index) : undefined;
    void spoken?.then((path) => {
      if (path && getRoom(b.code)?.state() === "question" && b.board.question?.index === index) v.mp3(path);
    });
    const endsAt = Number(msg.endsAt);
    for (let s = 5; s >= 1; s--) {
      const at = endsAt - s * 1000 - Date.now();
      if (at > 0) b.hurryTimers.push(setTimeout(() => !v.isBusy && v.sfx("tick", "now"), at));
    }
  } else if (msg.t === "reveal") {
    for (const t of b.hurryTimers.splice(0)) clearTimeout(t);
    v.sfx("reveal", "now");
  } else if (msg.t === "end") {
    for (const t of b.hurryTimers.splice(0)) clearTimeout(t);
    v.sfx("fanfare", "now");
  }
}

// ---------- lifecycle ----------

function onRoomEvent(b: DiscordBattle, msg: BattleEvent) {
  const st = b.board;
  switch (msg.t) {
    case "room": {
      const prev = st.room?.state;
      st.room = msg as BoardState["room"];
      if (prev === "lobby" && st.room?.state === "lobby") scheduleEdit(b);
      else if (prev !== st.room?.state) scheduleEdit(b, true);
      if (st.room?.state === "question") void setVoiceStatus(b.voiceChannelId, copy(b.loc).battle.status(st.room.index + 1, st.room.total));
      break;
    }
    case "countdown":
      st.countdown = { endsAt: Date.now() + Number(msg.durationMs) };
      scheduleEdit(b, true);
      break;
    case "question":
      st.question = { ...(msg as unknown as NonNullable<BoardState["question"]>), endsAt: Date.now() + Number(msg.durationMs) };
      st.progress = { answered: 0, total: st.room?.players.length ?? 0 };
      st.nextAt = undefined;
      scheduleEdit(b, true);
      break;
    case "progress":
      st.progress = msg as unknown as BoardState["progress"];
      scheduleEdit(b);
      break;
    case "reveal":
      st.reveal = msg as unknown as BoardState["reveal"];
      st.nextAt = Date.now() + AUTO_ADVANCE_MS;
      scheduleEdit(b, true);
      break;
    case "end":
      st.end = msg as unknown as BoardState["end"];
      void finish(b).catch((err) => recordError("battle finish", err));
      break;
    case "closed":
      st.closed = true;
      scheduleEdit(b, true);
      cleanup(b);
      break;
  }
  onVoiceEvent(b, msg);
}

async function finish(b: DiscordBattle) {
  const c = copy(b.loc);
  const ranking = b.board.end?.ranking ?? [];
  try {
    const png = await renderCard(
      PodiumCard({
        top: ranking.slice(0, 3).map((r) => ({ name: r.name, score: r.score })),
        title: b.title,
        players: ranking.length,
        labels: { points: (n) => c.battle.points(n), players: c.battle.players(ranking.length) },
      }),
    );
    b.podium = new AttachmentBuilder(png, { name: "podium.png" });
  } catch (err) {
    recordError("podium render", err);
  }
  lastConfig.set(b.channelId, { lessonIds: b.lessonIds, count: b.count, seconds: b.seconds, at: Date.now() });
  logEvent("battle_end", { guildId: b.guildId, userId: b.hostDiscordId, detail: { code: b.code, players: ranking.length } });
  scheduleEdit(b, true);
  // Let the fanfare play, then leave the call.
  setTimeout(() => cleanup(b), 6_000);
}

function cleanup(b: DiscordBattle) {
  if (battles.get(b.code) !== b) return;
  battles.delete(b.code);
  b.unsubscribe();
  for (const t of b.hurryTimers.splice(0)) clearTimeout(t);
  void setVoiceStatus(b.voiceChannelId, null);
  b.offVoice();
  b.voice?.release();
  b.voice = null;
}

/** Stop every Discord battle (the bot is stopping). */
export function stopAllBattles() {
  for (const b of [...battles.values()]) {
    endRoom(b.code, "bot");
    cleanup(b);
  }
}

export interface StartBattleInput {
  guildId: string;
  channelId: string;
  host: Participant;
  hostDiscordId: string | null;
  lessonIds: string[];
  count: number;
  seconds: BattleSettings["questionSeconds"];
  voiceChannelId: string | null;
  /** The command that started it (its reply becomes the board); else the board is posted. */
  interaction?: ChatInputCommandInteraction | ButtonInteraction;
  /** The host plays along (a Discord host does; an admin starting from the site doesn't). */
  hostPlays: boolean;
}

export type StartBattleResult = { ok: true; code: string } | { ok: false; error: string };

export async function startBattle(input: StartBattleInput): Promise<StartBattleResult> {
  const settingsG = guildSettings(input.guildId);
  const loc = settingsG.locale;
  const c = copy(loc);
  // The room asks for each question's reading time when it starts; the board exists by then.
  let board: DiscordBattle | null = null;
  const res = await createRoom({
    host: input.host,
    hostPlays: input.hostPlays,
    lessonIds: input.lessonIds,
    count: input.count,
    settings: { questionSeconds: input.seconds },
    origin: "discord",
    autoAdvanceMs: AUTO_ADVANCE_MS,
    readingMs: (index) => (board ? readingFor(board, index) : 0),
  });
  if (!res.ok) return { ok: false, error: res.error === "NOT_ENOUGH_QUESTIONS" ? c.battle.notEnough : c.battle.noLessons };
  const room = res.room;
  const snapshot = room.snapshot() as BoardState["room"];
  const guild = getClient()?.guilds.cache.get(input.guildId) ?? null;
  const b: DiscordBattle = {
    code: room.code,
    guildId: input.guildId,
    channelId: input.channelId,
    message: null,
    interaction: input.interaction ?? null,
    createdAt: Date.now(),
    hostDiscordId: input.hostDiscordId,
    hostName: input.host.name,
    loc,
    title: room.title,
    lessonIds: input.lessonIds,
    count: Number(snapshot?.total ?? input.count),
    seconds: input.seconds,
    voiceChannelId: settingsG.voice ? input.voiceChannelId : null,
    voice: null,
    offVoice: () => {},
    speak: settingsG.speak && (await ttsAvailable()),
    board: { room: snapshot },
    lastEdit: 0,
    editTimer: null,
    editing: null,
    hurryTimers: [],
    unsubscribe: () => {},
    spoken: new Map(),
    spokenMs: new Map(),
    podium: null,
  };
  board = b;
  battles.set(b.code, b);
  b.unsubscribe = observeRoom(b.code, (msg) => onRoomEvent(b, msg));

  // The board: the command's reply, or a new message in the channel.
  const body = render(b);
  try {
    if (input.interaction) {
      if (input.interaction.deferred || input.interaction.replied) await input.interaction.editReply(v2edit(body));
      else await input.interaction.reply(v2(body));
      b.message = await input.interaction.fetchReply();
    } else {
      const channel = await getClient()?.channels.fetch(input.channelId);
      if (!channel?.isSendable()) throw new Error("channel not sendable");
      b.message = await channel.send(v2(body));
    }
  } catch (err) {
    recordError("battle board post", err);
    endRoom(b.code, "bot");
    cleanup(b);
    return { ok: false, error: c.common.error };
  }

  if (b.voiceChannelId && guild) {
    const v = await GuildVoice.join(guild, b.voiceChannelId, "battle");
    if (v && battles.get(b.code) !== b) v.release(); // stopped while joining
    else if (v) {
      b.voice = v;
      // Kicked or disconnected: play on without sound.
      b.offVoice = v.onDestroy(() => {
        b.voice = null;
        for (const t of b.hurryTimers.splice(0)) clearTimeout(t);
      });
      v.sfx("join");
      if (b.speak) prepareSpeech(b);
      void setVoiceStatus(b.voiceChannelId, c.battle.statusLobby);
    } else {
      b.voiceChannelId = null;
      scheduleEdit(b);
    }
  }
  logEvent("battle_start", { guildId: b.guildId, userId: b.hostDiscordId, detail: { code: b.code, lessons: input.lessonIds.length, voice: !!b.voice } });
  return { ok: true, code: b.code };
}

// ---------- interactions ----------

const memberVoiceChannel = (i: ChatInputCommandInteraction | ButtonInteraction) => (i.member as GuildMember | null)?.voice?.channelId ?? null;

const canManage = (i: ButtonInteraction) => !!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild);

/** /battle [lesson] [reader] [questions] [seconds] */
export async function onBattleCommand(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!ctx.guildId) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.guildOnly))], { ephemeral: true }));
  const lessonId = i.options.getString("lesson");
  const readerId = i.options.getString("reader");
  let lessonIds: string[];
  if (lessonId) {
    const l = scopedLesson(ctx.guildId, lessonId);
    if (!l) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.lessonNotFound))], { ephemeral: true }));
    lessonIds = [l.id];
  } else {
    lessonIds = lessonsInScope(ctx.guildId, { readerId: readerId ?? undefined }).map((l) => l.id);
  }
  if (!lessonIds.length) return i.reply(v2([card(COLOR.pink).addTextDisplayComponents(text(c.common.noContent))], { ephemeral: true }));
  const count = Math.min(COUNT_MAX, Math.max(COUNT_MIN, i.options.getInteger("questions") ?? 10));
  const secondsRaw = i.options.getInteger("seconds") ?? DISCORD_DEFAULT_SECONDS;
  const seconds = ((QUESTION_SECONDS as readonly number[]).includes(secondsRaw) ? secondsRaw : DISCORD_DEFAULT_SECONDS) as BattleSettings["questionSeconds"];
  await i.deferReply();
  const res = await startBattle({
    guildId: ctx.guildId,
    channelId: i.channelId,
    host: ctx.me.participant,
    hostDiscordId: ctx.me.discordId,
    lessonIds,
    count,
    seconds,
    voiceChannelId: memberVoiceChannel(i),
    interaction: i,
    hostPlays: true,
  });
  if (!res.ok) await i.editReply(v2edit([card(COLOR.pink).addTextDisplayComponents(text(res.error))]));
}

const ephemeralNote = (i: ButtonInteraction, msg: string, color: number = COLOR.muted) => i.reply(v2([card(color).addTextDisplayComponents(text(msg))], { ephemeral: true }));

export async function onBattleButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, code, a, bArg] = args;
  const { c } = ctx;
  if (action === "again") {
    const cfg = lastConfig.get(code!);
    if (!cfg || !ctx.guildId) return ephemeralNote(i, c.common.expired);
    await i.deferReply();
    const res = await startBattle({
      guildId: ctx.guildId,
      channelId: i.channelId,
      host: ctx.me.participant,
      hostDiscordId: ctx.me.discordId,
      lessonIds: cfg.lessonIds,
      count: cfg.count,
      seconds: cfg.seconds,
      voiceChannelId: memberVoiceChannel(i),
      interaction: i,
      hostPlays: true,
    });
    if (!res.ok) await i.editReply(v2edit([card(COLOR.pink).addTextDisplayComponents(text(res.error))]));
    return;
  }
  const b = battles.get(code!);
  const room = getRoom(code!);
  if (!b || !room) return ephemeralNote(i, c.battle.closed);
  const isHost = room.hostId === ctx.me.participant.id || (b.hostDiscordId !== null && b.hostDiscordId === ctx.me.discordId);

  if (action === "join") {
    const res = joinRoom(code!, ctx.me.participant);
    if (!res.ok) return ephemeralNote(i, res.error === "ROOM_FULL" ? c.battle.full : c.battle.closed, COLOR.pink);
    return ephemeralNote(i, `🙋 ${c.battle.joined}${ctx.me.userId ? "" : `\n-# ${c.common.linkHint}`}`, COLOR.mint);
  }
  if (action === "start") {
    if (!isHost && !canManage(i)) return ephemeralNote(i, c.battle.onlyHost(b.hostName));
    startRoom(code!);
    return i.deferUpdate();
  }
  if (action === "stop") {
    if (!isHost && !canManage(i)) return ephemeralNote(i, c.battle.onlyHost(b.hostName));
    endRoom(code!, "host");
    return i.deferUpdate();
  }
  if (action === "activity") {
    try {
      await i.launchActivity();
      logEvent("activity_open", { guildId: ctx.guildId, userId: ctx.me.discordId, detail: { from: "battle" } });
    } catch {
      return ephemeralNote(i, ctx.c.play.failed, COLOR.pink);
    }
    return;
  }
  if (action === "ans") {
    const index = Number(a);
    const value = Number(bArg);
    // Late joiners play from the question they answer.
    if (!roomPlayers(code!).some((p) => p.id === ctx.me.participant.id)) joinRoom(code!, ctx.me.participant);
    const q = roomQuestion(code!, index);
    const answer = q?.data.type === "tf" ? value === 1 : value;
    const res = submitAnswer(code!, ctx.me.participant.id, index, answer);
    if (res.ok) {
      const mark = q?.data.type === "tf" ? (answer ? `✅ ${c.common.true}` : `❌ ${c.common.false}`) : `${ANSWER_MARK[value]} **${LETTERS[value]}**`;
      return ephemeralNote(i, c.battle.lockedIn(mark), COLOR.primary);
    }
    const msg = res.error === "ALREADY_ANSWERED" ? c.battle.already : res.error === "TOO_LATE" ? c.battle.tooLate : c.battle.notNow;
    return ephemeralNote(i, msg);
  }
  return i.deferUpdate();
}
