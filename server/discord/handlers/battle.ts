// Quiz battles in Discord: one live "board" message that is edited in place (lobby →
// countdown → question → reveal → podium), each state a picture in the site's style with
// Discord's buttons under it, and one private "Jouw spel" panel per player. When the host is
// in a voice channel the bot joins to play sound effects and read the questions aloud. The
// room lives in the shared battle engine (server/live/battle.ts), so the site can join with
// the code and the Activity (game window in the call) can join the same room.
import {
  ButtonBuilder,
  CheckboxGroupBuilder,
  LabelBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  RadioGroupBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  type ActionRowBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Message,
  type MessageActionRowComponentBuilder,
  type MessageEditOptions,
  type ModalSubmitInteraction,
} from "discord.js";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db";
import type { QuestionData } from "../../db/schema";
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
import { DIFFICULTIES, DISCORD_DEFAULT_SECONDS, QUESTION_SECONDS, isDoubled, type BattleSettings } from "../../../shared/battle";
import { mp3Info } from "../../lib/audio-codec";
import type { Ctx } from "../context";
import { guildSettings, lessonsInScope, readersInScope, scopedLesson } from "../guilds";
import { copy, type Copy, type Loc } from "../i18n";
import { logEvent, recordError } from "../events";
import { emo } from "../emoji";
import { people } from "../avatars";
import { battleReviews } from "../review";
import { lobbyScene, podiumScene, questionScene, revealScene, type Scene } from "../scenes";
import { capOptions, shapesFor, type ShapeName } from "../shapes";
import { GuildVoice } from "../voice/guild-voice";
import { speech, ttsAvailable } from "../voice/tts";
import { readingMs } from "../voice/reading";
import { ButtonStyle, button, cid, clip, cmd, editKeep, line, linkButton, md, note, quoteBlock, relTime, row, sceneEdit, sceneMessage, siteUrl, type SceneMessage } from "../ui";
import { setVoiceStatus } from "../voice-status";
import { getClient } from "../client";
import { failPrivately } from "./deliver";

/** Pause after a reveal before the next question (the board shows a countdown). */
const AUTO_ADVANCE_MS = 8_000;
/** Interaction tokens live 15 minutes; after that the board is edited with the bot token. */
const TOKEN_MS = 14 * 60_000;
const MIN_EDIT_GAP_MS = 1_200;
/** While people join, the lobby picture is redrawn at most this often (the count in the text changes at once). */
const LOBBY_REDRAW_MS = 3_000;

const COUNTS = [5, 10, 15, 20] as const;

/** What the setup form asks; kept to prefill "Nog een battle". */
export type BattleSetup = {
  source: "all" | { lesson: string } | { reader: string };
  count: 5 | 10 | 15 | 20;
  seconds: 10 | 20 | 30 | 60;
  difficulty: "easy" | "mixed" | "hard";
  speak: boolean;
  lastDouble: boolean;
  showScoreboard: boolean;
};

/** The engine's defaults, except the answer time: 30 s after the question is read aloud. */
const DEFAULT_SETUP: BattleSetup = { source: "all", count: 10, seconds: DISCORD_DEFAULT_SECONDS, difficulty: "mixed", speak: true, lastDouble: false, showScoreboard: true };

type Row = ActionRowBuilder<MessageActionRowComponentBuilder>;
type Ranked = { id: string; name: string; score: number; rank: number; streak?: number };
type RoomMsg = BattleEvent & { state: string; hostId: string; players: Ranked[]; total: number; index: number; settings: BattleSettings };
type QuestionMsg = { index: number; total: number; question: { id: string; prompt: string; type: string; options?: string[] }; durationMs: number; doubled: boolean };
type RevealMsg = {
  index: number;
  correctAnswer: unknown;
  explanation: string;
  results: Record<string, { answer: unknown; correct: boolean; points: number } | null>;
  ranking: Ranked[];
};
type EndMsg = { ranking: Ranked[]; xp: Record<string, number>; badges: Record<string, string[]> };

interface BoardState {
  room?: RoomMsg;
  countdown?: { endsAt: number };
  /** `data`: the full question (with its answer), for the options shown and the answer buttons. */
  question?: QuestionMsg & { startedAt: number; endsAt: number; data: QuestionData | null };
  progress?: { answered: number; total: number };
  reveal?: RevealMsg;
  end?: EndMsg;
  closed?: boolean;
  nextAt?: number;
}

/** A Discord player: their language (for their panel) and their answers (`option`: the place it shows in). */
interface Player {
  loc: Loc;
  answers: Map<number, { option: number; ms: number; position: number }>;
  /** A one-off line for the next panel edit ("you've already answered"). */
  notice: string | null;
}

interface DiscordBattle {
  code: string;
  guildId: string;
  channelId: string;
  message: Message | null;
  interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction | null;
  createdAt: number;
  /** The board exists; edits before that wait for it. */
  posted: boolean;
  dirty: boolean;
  hostDiscordId: string | null;
  hostName: string;
  loc: Loc;
  title: string;
  /** "1.1A · Bedrijfskunde" per lesson id: each question's chip. */
  lessons: Map<string, string>;
  count: number;
  seconds: BattleSettings["questionSeconds"];
  /** The form's answers, or for a battle from the site what it amounts to: "Nog een battle" starts from it. */
  setup: BattleSetup;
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
  /** The picture on the board now: text-only edits keep it. */
  shown: Scene | null;
  lobby: { key: string; ready: boolean; at: number; scene: Promise<Scene | null> } | null;
  lobbyTimer: ReturnType<typeof setTimeout> | null;
  /** Question pictures, drawn while the lobby fills ("index/total:questionId:points"). */
  questionScenes: Map<string, Promise<Scene | null>>;
  revealScene: { index: number; scene: Promise<Scene | null> } | null;
  podium: Promise<Scene | null> | null;
  panels: GamePanels;
  players: Map<string, Player>;
  /** Places at the latest reveal and the one before (for "1 omhoog"). */
  ranks: Map<string, number>;
  prevRanks: Map<string, number>;
}

const battles = new Map<string, DiscordBattle>();
/** The setup of recent battles by code, and each host's last one per server: "Nog een battle" starts from them. */
const setups = new Map<string, BattleSetup>();
const lastSetups = new Map<string, BattleSetup>();
const remember = (map: Map<string, BattleSetup>, key: string, setup: BattleSetup) => {
  map.delete(key);
  map.set(key, setup);
  while (map.size > 500) map.delete(map.keys().next().value as string);
};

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

// ---------- the setup form ----------

/** "1.1A · Bedrijfskunde" per lesson, and what the battle is about (title and lessons). */
function describe(lessonIds: string[], loc: Loc) {
  const rows = lessonIds.length
    ? db
        .select({ id: schema.lesson.id, code: schema.lesson.code, title: schema.lesson.title, readerId: schema.lesson.readerId, reader: schema.reader.title })
        .from(schema.lesson)
        .innerJoin(schema.reader, eq(schema.reader.id, schema.lesson.readerId))
        .where(inArray(schema.lesson.id, lessonIds))
        .all()
    : [];
  const chips = new Map(rows.map((l) => [l.id, `${l.code} · ${l.title}`]));
  const title = rows.length === 1 ? chips.get(rows[0]!.id)! : new Set(rows.map((l) => l.readerId)).size === 1 ? rows[0]!.reader : copy(loc).form.all;
  return { chips, title, rows };
}

/**
 * A battle started without the form (from the site) as a setup, so "Nog een battle" starts from
 * it: its lesson, its reader or everything, the count the form offers nearest to its own, and
 * its settings.
 */
export function setupOf(o: {
  lessons: { id: string; readerId: string }[];
  count: number;
  seconds: BattleSettings["questionSeconds"];
  settings: Pick<BattleSettings, "difficulty" | "points" | "showScoreboard">;
  speak: boolean;
}): BattleSetup {
  const readers = new Set(o.lessons.map((l) => l.readerId));
  const source: BattleSetup["source"] = o.lessons.length === 1 ? { lesson: o.lessons[0]!.id } : readers.size === 1 ? { reader: o.lessons[0]!.readerId } : "all";
  const count = COUNTS.reduce((best, n) => (Math.abs(n - o.count) < Math.abs(best - o.count) ? n : best));
  return {
    source,
    count,
    seconds: o.seconds,
    difficulty: o.settings.difficulty,
    speak: o.speak,
    lastDouble: o.settings.points === "lastDouble",
    showScoreboard: o.settings.showScoreboard,
  };
}

const readerTitle = (id: string) => db.select({ title: schema.reader.title }).from(schema.reader).where(eq(schema.reader.id, id)).get()?.title ?? id;

const label = (text: string, description?: string) => {
  const l = new LabelBuilder().setLabel(clip(text, 45));
  return description ? l.setDescription(clip(description, 100)) : l;
};
const radio = (id: string, options: { label: string; value: string; default: boolean }[]) => new RadioGroupBuilder().setCustomId(id).addOptions(options);

/**
 * The setup form. A lesson or reader given with /battle (or the last battle's lesson) shows as
 * text instead of the subject select; the modal's custom id carries it.
 */
export function battleForm(o: { lesson?: string; reader?: string; last?: BattleSetup; speech: boolean; readers: { id: string; title: string }[]; loc: Loc }): ModalBuilder {
  const c = copy(o.loc).form;
  const last = o.last ?? DEFAULT_SETUP;
  const src = last.source;
  const lesson = o.lesson ?? (typeof src === "object" && "lesson" in src ? src.lesson : undefined);
  const reader = lesson ? undefined : o.reader;
  const modal = new ModalBuilder().setTitle(clip(c.title, 45));
  if (lesson || reader) {
    const name = lesson ? (describe([lesson], o.loc).chips.get(lesson) ?? lesson) : (o.readers.find((r) => r.id === reader)?.title ?? readerTitle(reader!));
    modal.setCustomId(lesson ? cid("battle", "form", "l", lesson) : cid("battle", "form", "r", reader!));
    modal.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${c.source}**\n${md(name)}`));
  } else {
    // At most 25 options: "all" and 24 readers, the last battle's reader always among them.
    const pre = typeof src === "object" && "reader" in src ? o.readers.find((r) => r.id === src.reader) : undefined;
    const readers = pre && o.readers.indexOf(pre) >= 24 ? [...o.readers.slice(0, 23), pre] : o.readers.slice(0, 24);
    const chosen = pre?.id ?? "all";
    modal.setCustomId(cid("battle", "form", "all"));
    modal.addLabelComponents(
      label(c.source, c.sourceHint).setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId("source")
          .addOptions({ label: c.all, value: "all", default: chosen === "all" }, ...readers.map((r) => ({ label: clip(r.title, 100), value: r.id, default: r.id === chosen }))),
      ),
    );
  }
  modal.addLabelComponents(
    label(c.count).setRadioGroupComponent(radio("count", COUNTS.map((n) => ({ label: String(n), value: String(n), default: n === last.count })))),
    label(c.tempo, o.speech ? c.tempoRead : c.tempoHint).setRadioGroupComponent(
      radio("seconds", QUESTION_SECONDS.map((s) => ({ label: c.tempos[s], value: String(s), default: s === last.seconds }))),
    ),
    label(c.difficulty).setRadioGroupComponent(radio("difficulty", DIFFICULTIES.map((d) => ({ label: c.difficulties[d], value: d, default: d === last.difficulty })))),
    label(c.extras).setCheckboxGroupComponent(
      new CheckboxGroupBuilder()
        .setCustomId("extras")
        .setMinValues(0)
        .setRequired(false)
        .addOptions(
          ...(o.speech ? [{ label: c.speak, value: "speak", default: last.speak }] : []),
          { label: c.lastDouble, value: "lastDouble", default: last.lastDouble },
          { label: c.showScoreboard, value: "showScoreboard", default: last.showScoreboard },
        ),
    ),
  );
  return modal;
}

type FormFields = Pick<ModalSubmitInteraction["fields"], "getRadioGroup" | "getCheckboxGroup" | "getStringSelectValues">;

/** The submitted form; `preselect` is the modal id's tail: ["all"], ["l", lessonId] or ["r", readerId]. */
export function readSetup(preselect: string[], f: FormFields): BattleSetup {
  // A field Discord leaves out (nothing ticked) reads as empty rather than throwing.
  const read = <T>(get: () => T): T | null => {
    try {
      return get() ?? null;
    } catch {
      return null;
    }
  };
  const pick = <T extends string | number>(id: string, allowed: readonly T[], fallback: T) => {
    const raw = read(() => f.getRadioGroup(id));
    return allowed.find((v) => String(v) === raw) ?? fallback;
  };
  const [kind, id] = preselect;
  let source: BattleSetup["source"] = "all";
  if (kind === "l" && id) source = { lesson: id };
  else if (kind === "r" && id) source = { reader: id };
  else {
    const value = read(() => f.getStringSelectValues("source"))?.[0];
    if (value && value !== "all") source = { reader: value };
  }
  const extras = new Set(read(() => f.getCheckboxGroup("extras")) ?? []);
  return {
    source,
    count: pick("count", COUNTS, DEFAULT_SETUP.count),
    seconds: pick("seconds", QUESTION_SECONDS, DEFAULT_SETUP.seconds),
    difficulty: pick("difficulty", DIFFICULTIES, DEFAULT_SETUP.difficulty),
    speak: extras.has("speak"),
    lastDouble: extras.has("lastDouble"),
    showScoreboard: extras.has("showScoreboard"),
  };
}

/** The lessons a setup battles on, within the server's scope (empty: nothing left to play). */
function lessonIdsFor(guildId: string, source: BattleSetup["source"]) {
  if (source === "all") return lessonsInScope(guildId).map((l) => l.id);
  if ("lesson" in source) {
    const l = scopedLesson(guildId, source.lesson);
    return l ? [l.id] : [];
  }
  return lessonsInScope(guildId, { readerId: source.reader }).map((l) => l.id);
}

// ---------- the "Jouw spel" panel ----------

type PanelBody = Pick<SceneMessage, "blocks" | "rows">;
type PanelClick = Pick<ButtonInteraction, "reply" | "deferUpdate" | "editReply">;

/**
 * "Jouw spel": one private message per player. Their first answer click replies with it; later
 * clicks are only acknowledged and the panel is edited through that first click's token. The
 * token lives 15 minutes, so from 14 minutes on a click makes a fresh panel and the old one is
 * left alone. Edits run one after another and each shows the state at that moment; an edit
 * that fails (dismissed, expired) drops the panel, so the next click makes a new one. Failures
 * are logged once per battle.
 */
export class GamePanels {
  private panels = new Map<string, { i: PanelClick; at: number; chain: Promise<void> }>();
  private logged = false;
  constructor(
    private readonly now: () => number = Date.now,
    private readonly onError: (err: unknown) => void = (err) => recordError("battle panel", err),
  ) {}

  /** Whether `id` has a panel that can still be edited. */
  fresh(id: string) {
    const p = this.panels.get(id);
    return !!p && this.now() - p.at < TOKEN_MS;
  }

  async click(id: string, i: PanelClick, body: () => PanelBody): Promise<void> {
    if (this.fresh(id)) {
      await i.deferUpdate();
      return this.update(id, body);
    }
    const panel = { i, at: this.now(), chain: Promise.resolve() };
    this.panels.set(id, panel);
    const sent = i.reply(sceneMessage({ scene: null, ...body() }, { ephemeral: true }) as never);
    // Edits wait for the panel to exist.
    panel.chain = sent.then(
      () => {},
      () => {},
    );
    try {
      await sent;
    } catch (err) {
      if (this.panels.get(id) === panel) this.panels.delete(id);
      throw err;
    }
  }

  update(id: string, body: () => PanelBody): Promise<void> {
    const p = this.panels.get(id);
    if (!p || !this.fresh(id)) return Promise.resolve();
    p.chain = p.chain.then(async () => {
      if (this.panels.get(id) !== p) return;
      try {
        await p.i.editReply(sceneEdit({ scene: null, ...body() }) as never);
      } catch (err) {
        if (this.panels.get(id) === p) this.panels.delete(id);
        if (!this.logged) {
          this.logged = true;
          this.onError(err);
        }
      }
    });
    return p.chain;
  }
}

// ---------- pictures ----------

const siteHost = () => siteUrl("/battle").replace(/^https?:\/\//, "");

/** A picture, or null when it can't be drawn (the board then shows the essentials as text). */
async function picture(what: string, draw: () => Promise<Scene>): Promise<Scene | null> {
  try {
    return await draw();
  } catch (err) {
    recordError(`battle ${what} picture`, err);
    return null;
  }
}

type Shown = { labels: string[]; shapes: ShapeName[]; ids: number[] };

/**
 * A question's answers in display order (at most six, the right one always among them), with
 * their shapes and the id each one's button sends: the option's index in the question (the
 * engine grades that), or for true/false 0 for Waar and 1 for Niet waar, shown in that order.
 */
function optionsOf(d: QuestionData | null | undefined, c: Copy): Shown {
  if (d?.type === "tf") return { labels: [c.common.true, c.common.false], shapes: shapesFor("tf", 2), ids: [0, 1] };
  if (d?.type !== "mc") return { labels: [], shapes: [], ids: [] };
  const { options, index } = capOptions(d.options, d.answer);
  return { labels: options, shapes: shapesFor("mc", options.length), ids: index };
}
/** The answer value a button id sends (true/false: 0 is Waar, true). */
const valueAt = (type: string, id: number) => (type === "tf" ? id === 0 : id);
/** The place an answer value shows in (-1: not shown). */
const placeOf = (o: Shown, type: string, value: unknown) => o.ids.indexOf(type === "tf" ? (value === true ? 0 : 1) : Number(value));

function lobbyChips(b: DiscordBattle) {
  const c = copy(b.loc);
  const s = b.board.room?.settings;
  return [
    c.scenes.questions(b.board.room?.total ?? b.count),
    c.battle.seconds(s?.questionSeconds ?? b.seconds),
    c.form.difficulties[s?.difficulty ?? "mixed"],
    b.speak && b.voiceChannelId ? c.battle.readAloud : null,
    s?.points === "lastDouble" ? c.battle.lastDouble : null,
  ].filter((x): x is string => !!x);
}

async function lobbyPicture(b: DiscordBattle, ready: boolean, chips: string[]) {
  const room = b.board.room;
  return picture("lobby", async () =>
    lobbyScene({ title: b.title, chips, players: await people(room?.players ?? []), hostId: room?.hostId ?? "", code: b.code, site: siteHost(), ready }, b.loc),
  );
}

const questionChips = (b: DiscordBattle, c: Copy, index: number, total: number, lessonId: string | undefined, doubled: boolean) =>
  [c.battle.question(index + 1, total), lessonId ? b.lessons.get(lessonId) : null, doubled ? c.battle.doubled : null].filter((x): x is string => !!x);

function questionPicture(b: DiscordBattle, index: number, total: number, doubled: boolean): Promise<Scene | null> {
  const q = roomQuestion(b.code, index);
  if (!q) return Promise.resolve(null);
  const key = `${index}/${total}:${q.id}:${doubled ? 2 : 1}`;
  let scene = b.questionScenes.get(key);
  if (!scene) {
    const c = copy(b.loc);
    const { labels, shapes } = optionsOf(q.data, c);
    scene = picture("question", () =>
      questionScene({ theme: "battle", chips: questionChips(b, c, index, total, q.lessonId, doubled), prompt: q.prompt, kind: "choice", options: labels, shapes }, b.loc),
    );
    b.questionScenes.set(key, scene);
  }
  return scene;
}

/** Draw every question while the lobby fills (as the speech is made), one at a time. */
async function prepareScenes(b: DiscordBattle) {
  for (let i = 0; ; i++) {
    const room = b.board.room;
    const total = room?.total ?? b.count;
    if (i >= total || battles.get(b.code) !== b) return;
    await questionPicture(b, i, total, isDoubled(room?.settings ?? { points: "normal" }, i + 1 >= total));
    // Let sockets and timers run between drawings.
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function revealPicture(b: DiscordBattle, r: RevealMsg): Promise<Scene | null> {
  const q = roomQuestion(b.code, r.index);
  const shown = b.board.question;
  if (!q || !shown) return null;
  const c = copy(b.loc);
  const o = optionsOf(q.data, c);
  const { labels, shapes } = o;
  const results = Object.values(r.results);
  return picture("reveal", async () => {
    // Who picked what, in ranking order.
    const pickers = await people(r.ranking.filter((p) => r.results[p.id]));
    const picks = labels.map((_, i) => pickers.filter((p) => r.results[p.id]?.answer === valueAt(q.data.type, o.ids[i]!)));
    return revealScene(
      {
        theme: "battle",
        chips: questionChips(b, c, shown.index, shown.total, q.lessonId, shown.doubled),
        prompt: q.prompt,
        options: labels,
        shapes,
        correct: [placeOf(o, q.data.type, r.correctAnswer)],
        picks,
        summary: c.scenes.score(results.filter((res) => res?.correct).length, results.length),
      },
      b.loc,
    );
  });
}

async function podiumPicture(b: DiscordBattle, end: EndMsg) {
  const top = end.ranking.slice(0, 3);
  return picture("podium", async () => {
    const who = await people(top);
    return podiumScene({ title: b.title, top: top.map((r, i) => ({ person: who[i]!, points: r.score })), players: end.ranking.length }, b.loc);
  });
}

// ---------- the board ----------

/** Host (or Manage Server) only; it stays on the board for the whole game. */
const stopButton = (b: DiscordBattle) => new ButtonBuilder().setCustomId(cid("battle", "stop", b.code)).setStyle(ButtonStyle.Danger).setEmoji(emo.btn("stop"));
const againButton = (b: DiscordBattle, c: Copy) => button(cid("battle", "again", b.code), c.battle.again, ButtonStyle.Primary, { emoji: emo.btn("swords") });
const reviewButton = (code: string, c: Copy) => button(cid("review", "b", code), c.battle.review, ButtonStyle.Secondary, { emoji: emo.btn("review") });

const topThree = (c: Copy, ranking: Ranked[]) => ranking.slice(0, 3).map((p) => `**${md(clip(p.name, 32))}** ${c.scenes.num(p.score)}`).join(" · ");
/** "Tussenstand na elke vraag": off means places show only on the podium, as on the site. */
const standingsShown = (b: DiscordBattle) => b.board.room?.settings.showScoreboard !== false;

interface View {
  scene: Scene | null;
  blocks: (string | null | false)[];
  rows: Row[];
}

async function lobbyView(b: DiscordBattle, c: Copy, ready: boolean): Promise<View> {
  const players = b.board.room?.players ?? [];
  const chips = lobbyChips(b);
  // What the picture shows: who's in and the settings.
  const key = `${ready}:${players.map((p) => p.id).join(",")}:${chips.join("|")}`;
  const now = Date.now();
  if (!b.lobby || (b.lobby.key !== key && (b.lobby.ready !== ready || now - b.lobby.at >= LOBBY_REDRAW_MS))) {
    b.lobby = { key, ready, at: now, scene: lobbyPicture(b, ready, chips) };
  } else if (b.lobby.key !== key && !b.lobbyTimer) {
    // Too soon for a new picture: the text has the count now, the picture follows.
    b.lobbyTimer = setTimeout(() => {
      b.lobbyTimer = null;
      scheduleEdit(b);
    }, b.lobby.at + LOBBY_REDRAW_MS - now);
  }
  const scene = await b.lobby.scene;
  const vc = b.voiceChannelId ? `<#${b.voiceChannelId}>` : null;
  const status =
    ready && b.board.countdown
      ? line(`${emo.txt("timer")} ${c.battle.startsAt(relTime(b.board.countdown.endsAt))}`)
      : line(`${emo.txt("players")} ${c.battle.players(players.length)}`, vc && (b.speak ? c.battle.readsIn(vc) : c.battle.callIn(vc)), c.battle.hostStarts(md(b.hostName)));
  const items = [button(cid("battle", "join", b.code), c.battle.join, ButtonStyle.Success, { emoji: emo.btn("join") })];
  if (!ready) items.push(button(cid("battle", "start", b.code), c.battle.start, ButtonStyle.Primary, { emoji: emo.btn("play") }));
  if (b.voiceChannelId) items.push(button(cid("battle", "activity", b.code), c.battle.openActivity, ButtonStyle.Secondary, { emoji: emo.btn("game") }));
  items.push(stopButton(b), linkButton(siteUrl(`/battle/${b.code}`), c.battle.site));
  return { scene, blocks: [!scene && `**${md(b.title)}** · ${c.scenes.joinCode} **${b.code}**`, status], rows: [row(...items)] };
}

function answerRows(b: DiscordBattle, index: number, { labels, shapes, ids }: Shown): Row[] {
  const buttons = labels.map((l, i) => button(cid("battle", "ans", b.code, index, ids[i]!), clip(l, 60) || "?", ButtonStyle.Secondary, { emoji: emo.shapeBtn(shapes[i]!) }));
  if (buttons.length <= 5) return [row(...buttons)];
  const half = Math.ceil(buttons.length / 2);
  return [row(...buttons.slice(0, half)), row(...buttons.slice(half))];
}

async function questionView(b: DiscordBattle, c: Copy, q: NonNullable<BoardState["question"]>): Promise<View> {
  const scene = await questionPicture(b, q.index, q.total, q.doubled);
  const shown = optionsOf(q.data, c);
  const progress = b.board.progress;
  const status = line(`${emo.txt("timer")} ${c.battle.closes(relTime(q.endsAt))}`, c.battle.answered(progress?.answered ?? 0, progress?.total ?? b.board.room?.players.length ?? 0));
  return { scene, blocks: [!scene && `**${md(q.question.prompt)}**`, status], rows: [...answerRows(b, q.index, shown), row(stopButton(b))] };
}

async function revealView(b: DiscordBattle, c: Copy, q: NonNullable<BoardState["question"]>, r: RevealMsg): Promise<View> {
  const scene = b.revealScene?.index === r.index ? await b.revealScene.scene : null;
  const o = optionsOf(q.data, c);
  const explanation = r.explanation?.replace(/\s+/g, " ").trim();
  return {
    scene,
    blocks: [
      !scene && `${emo.txt("correct")} ${c.scenes.rightAnswer(md(o.labels[placeOf(o, q.question.type, r.correctAnswer)] ?? ""))}`,
      explanation && quoteBlock(explanation, 600),
      standingsShown(b) && r.ranking.length > 0 && `${emo.txt("crown")} ${topThree(c, r.ranking)}`,
      !!b.board.nextAt && q.index + 1 < q.total && line(`${emo.txt("timer")} ${c.battle.nextIn(relTime(b.board.nextAt))}`),
    ],
    rows: [row(...(standingsShown(b) ? [button(cid("battle", "rank", b.code), c.battle.standings, ButtonStyle.Secondary, { emoji: emo.btn("chart") })] : []), stopButton(b))],
  };
}

async function boardView(b: DiscordBattle): Promise<View> {
  const c = copy(b.loc);
  const st = b.board;
  if (st.end) {
    const scene = await (b.podium ?? Promise.resolve(null));
    return {
      scene,
      blocks: [!scene && `${emo.txt("trophy")} ${topThree(c, st.end.ranking)}`, line(c.battle.xpNote)],
      rows: [row(reviewButton(b.code, c), againButton(b, c), linkButton(siteUrl("/battle"), c.battle.site))],
    };
  }
  if (st.closed) return { scene: null, blocks: [`${emo.txt("battle")} ${c.battle.closed}`], rows: [row(againButton(b, c))] };
  const state = st.room?.state ?? "lobby";
  const q = st.question;
  if (state === "lobby" || state === "countdown" || !q) return lobbyView(b, c, state !== "lobby");
  if (state === "reveal" && st.reveal?.index === q.index) return revealView(b, c, q, st.reveal);
  return questionView(b, c, q);
}

const messageOf = (v: View): SceneMessage => ({ scene: v.scene, blocks: v.blocks.filter((x): x is string => !!x), rows: v.rows });

async function pushEdit(b: DiscordBattle) {
  b.editTimer = null;
  b.lastEdit = Date.now();
  try {
    const m = messageOf(await boardView(b));
    const fresh = !!b.interaction && Date.now() - b.createdAt < TOKEN_MS;
    if (!fresh && !b.message) return;
    const edit = (p: MessageEditOptions) => (fresh ? b.interaction!.editReply(p as never) : b.message!.edit(p)) as Promise<Message>;
    if (m.scene && m.scene === b.shown) {
      await editKeep(edit, m.scene, m);
    } else {
      b.shown = null;
      await edit(sceneEdit(m) as MessageEditOptions);
      b.shown = m.scene;
    }
  } catch (err) {
    b.shown = null;
    recordError("battle board edit", err);
  }
}

/** Coalesce edits: at most one per MIN_EDIT_GAP_MS (Discord rate-limits message edits). */
function scheduleEdit(b: DiscordBattle, urgent = false) {
  if (!b.posted) return void (b.dirty = true);
  if (b.editTimer) {
    if (!urgent) return;
    clearTimeout(b.editTimer);
  }
  const wait = Math.max(0, MIN_EDIT_GAP_MS - (Date.now() - b.lastEdit));
  b.editTimer = setTimeout(() => {
    b.editing = (b.editing ?? Promise.resolve()).then(() => pushEdit(b)).catch((err) => recordError("battle board edit", err));
  }, urgent ? Math.min(wait, 400) : wait);
}

// ---------- the panels ----------

/** A player's panel as it should look now: their answer, the reveal, or the end. */
function panelBody(b: DiscordBattle, pid: string): PanelBody {
  const p = b.players.get(pid);
  const c = copy(p?.loc ?? b.loc);
  const notice = p?.notice ?? null;
  if (p) p.notice = null;
  const st = b.board;
  if (st.end) {
    const me = st.end.ranking.find((r) => r.id === pid);
    const xp = st.end.xp[pid];
    const badges = st.end.badges[pid]?.length ?? 0;
    return {
      blocks: [
        `${emo.txt("trophy")} ${me ? `${c.battle.finished(me.rank, st.end.ranking.length)} · ${c.battle.points(me.score)}` : c.battle.title}`,
        xp !== undefined ? line(`${emo.txt("xp")} ${c.common.xp(xp)}`, badges > 0 && `${emo.txt("sparkles")} ${c.battle.newBadges(badges)}`) : line(c.common.linkHint(cmd("link"))),
      ].filter(Boolean),
      rows: [row(reviewButton(b.code, c))],
    };
  }
  if (st.closed) return { blocks: [`${emo.txt("battle")} ${c.battle.closed}`], rows: [row(reviewButton(b.code, c))] };
  const q = st.question;
  if (!q) return { blocks: [line(notice) || c.battle.title] };
  const o = optionsOf(q.data, c);
  const answer = (i: number) => `${emo.shapeTxt(o.shapes[i] ?? "triangle")} **${md(clip(o.labels[i] ?? "", 80))}**`;
  // Revealed: the next question replaces `st.question`, so this is still the latest result.
  const r = st.reveal?.index === q.index ? st.reveal : null;
  if (r) {
    const res = r.results[pid];
    const right = answer(placeOf(o, q.question.type, r.correctAnswer));
    const me = r.ranking.find((x) => x.id === pid);
    const before = b.prevRanks.get(pid);
    const move = me && before !== undefined && before !== me.rank ? (before > me.rank ? c.battle.up(before - me.rank) : c.battle.down(me.rank - before)) : null;
    return {
      blocks: [
        res?.correct ? `${emo.txt("correct")} ${c.battle.right(res.points)}` : res ? `${emo.txt("wrong")} ${c.battle.wrong(right)}` : `${emo.txt("timer")} ${c.battle.missed(right)}`,
        line(notice, standingsShown(b) && me && `${c.battle.place(me.rank)}${move ? ` (${move})` : ""}`, me && (me.streak ?? 0) >= 2 && `${emo.txt("streak")} ${c.battle.streak(me.streak!)}`),
      ].filter(Boolean),
    };
  }
  const mine = p?.answers.get(q.index);
  if (!mine) return { blocks: [line(notice, c.battle.question(q.index + 1, q.total)) || c.battle.title] };
  return { blocks: [c.battle.picked(answer(mine.option), mine.ms), line(notice ?? c.battle.pickedHint(mine.position))] };
}

const updatePanels = (b: DiscordBattle) => {
  for (const pid of b.players.keys()) void b.panels.update(pid, () => panelBody(b, pid));
};

/** Every player's wrong (or missing) answer, kept for "Bekijk je fouten". Never written to question_result. */
function recordMistakes(b: DiscordBattle, r: RevealMsg) {
  const q = roomQuestion(b.code, r.index);
  if (!q) return;
  // The index keeps two questions with the same prompt apart.
  const view = { index: r.index, prompt: q.prompt, type: q.data.type, options: q.data.type === "mc" ? q.data.options : undefined, answer: r.correctAnswer, explanation: r.explanation };
  battleReviews.reveal(b.code, b.title, view, r.results, Object.keys(r.results));
}

// ---------- voice ----------

function spokenText(b: DiscordBattle, index: number) {
  const q = roomQuestion(b.code, index);
  if (!q) return null;
  const c = copy(b.loc);
  const d = q.data;
  const opts = d.type === "mc" || d.type === "tf" ? ` ${c.battle.spokenOptions(optionsOf(d, c).labels)}` : "";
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
      st.room = msg as RoomMsg;
      if (prev === "lobby" && st.room.state === "lobby") scheduleEdit(b);
      else if (prev !== st.room.state) scheduleEdit(b, true);
      if (st.room.state === "question") void setVoiceStatus(b.voiceChannelId, copy(b.loc).battle.status(st.room.index + 1, st.room.total));
      break;
    }
    case "countdown":
      st.countdown = { endsAt: Date.now() + Number(msg.durationMs) };
      scheduleEdit(b, true);
      break;
    case "question": {
      const now = Date.now();
      const q = msg as unknown as QuestionMsg;
      st.question = { ...q, startedAt: now, endsAt: now + Number(q.durationMs), data: roomQuestion(b.code, Number(q.index))?.data ?? null };
      st.progress = { answered: 0, total: st.room?.players.length ?? 0 };
      st.nextAt = undefined;
      scheduleEdit(b, true);
      break;
    }
    case "progress":
      st.progress = msg as unknown as BoardState["progress"];
      scheduleEdit(b);
      break;
    case "reveal": {
      const r = msg as unknown as RevealMsg;
      st.reveal = r;
      st.nextAt = Date.now() + AUTO_ADVANCE_MS;
      b.prevRanks = b.ranks;
      b.ranks = new Map(r.ranking.map((p) => [p.id, p.rank]));
      b.revealScene = { index: r.index, scene: revealPicture(b, r) };
      scheduleEdit(b, true);
      recordMistakes(b, r);
      updatePanels(b);
      break;
    }
    case "end":
      st.end = msg as unknown as EndMsg;
      finish(b);
      battleReviews.end(b.code);
      updatePanels(b);
      break;
    case "closed":
      // After the podium (the bot stopping) the podium stays.
      if (!st.end) {
        st.closed = true;
        scheduleEdit(b, true);
        battleReviews.end(b.code);
        updatePanels(b);
      }
      cleanup(b);
      break;
  }
  onVoiceEvent(b, msg);
}

function finish(b: DiscordBattle) {
  const end = b.board.end!;
  b.podium = podiumPicture(b, end);
  logEvent("battle_end", { guildId: b.guildId, userId: b.hostDiscordId, detail: { code: b.code, players: end.ranking.length } });
  scheduleEdit(b, true);
  // Let the fanfare play, then leave the call.
  setTimeout(() => cleanup(b), 6_000);
}

function cleanup(b: DiscordBattle) {
  if (battles.get(b.code) !== b) return;
  battles.delete(b.code);
  b.unsubscribe();
  for (const t of b.hurryTimers.splice(0)) clearTimeout(t);
  if (b.lobbyTimer) clearTimeout(b.lobbyTimer);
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
  /** The setup form's answers. Battles started from the site use the defaults; "Nog een battle" then starts from `setupOf` the battle. */
  setup?: BattleSetup;
  voiceChannelId: string | null;
  /** The interaction that started it (its reply becomes the board); else the board is posted. */
  interaction?: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;
  /** The host plays along (a Discord host does; an admin starting from the site doesn't). */
  hostPlays: boolean;
}

export type StartBattleResult = { ok: true; code: string } | { ok: false; error: string };

export async function startBattle(input: StartBattleInput): Promise<StartBattleResult> {
  const settingsG = guildSettings(input.guildId);
  const loc = settingsG.locale;
  const c = copy(loc);
  const s = input.setup;
  // The room asks for each question's reading time when it starts; the board exists by then.
  let board: DiscordBattle | null = null;
  const res = await createRoom({
    host: input.host,
    hostPlays: input.hostPlays,
    lessonIds: input.lessonIds,
    count: input.count,
    settings: { questionSeconds: input.seconds, ...(s && { difficulty: s.difficulty, points: s.lastDouble ? "lastDouble" : "normal", showScoreboard: s.showScoreboard }) },
    origin: "discord",
    autoAdvanceMs: AUTO_ADVANCE_MS,
    readingMs: (index) => (board ? readingFor(board, index) : 0),
  });
  if (!res.ok) return { ok: false, error: res.error === "NOT_ENOUGH_QUESTIONS" ? c.battle.notEnough : c.battle.noLessons };
  const room = res.room;
  const snapshot = room.snapshot() as RoomMsg;
  const about = describe(input.lessonIds, loc);
  const guild = getClient()?.guilds.cache.get(input.guildId) ?? null;
  const speak = settingsG.speak && (s?.speak ?? true) && (await ttsAvailable());
  const b: DiscordBattle = {
    code: room.code,
    guildId: input.guildId,
    channelId: input.channelId,
    message: null,
    interaction: input.interaction ?? null,
    createdAt: Date.now(),
    posted: false,
    dirty: false,
    hostDiscordId: input.hostDiscordId,
    hostName: input.host.name,
    loc,
    title: about.chips.size ? about.title : room.title,
    lessons: about.chips,
    count: Number(snapshot?.total ?? input.count),
    seconds: input.seconds,
    setup: s ?? setupOf({ lessons: about.rows, count: input.count, seconds: input.seconds, settings: snapshot.settings, speak }),
    voiceChannelId: settingsG.voice ? input.voiceChannelId : null,
    voice: null,
    offVoice: () => {},
    speak,
    board: { room: snapshot },
    lastEdit: 0,
    editTimer: null,
    editing: null,
    hurryTimers: [],
    unsubscribe: () => {},
    spoken: new Map(),
    spokenMs: new Map(),
    shown: null,
    lobby: null,
    lobbyTimer: null,
    questionScenes: new Map(),
    revealScene: null,
    podium: null,
    panels: new GamePanels(),
    players: new Map(),
    ranks: new Map(),
    prevRanks: new Map(),
  };
  board = b;
  battles.set(b.code, b);
  remember(setups, b.code, b.setup);
  b.unsubscribe = observeRoom(b.code, (msg) => onRoomEvent(b, msg));

  // The board: the interaction's reply, or a new message in the channel.
  try {
    const m = messageOf(await boardView(b));
    if (input.interaction) {
      if (input.interaction.deferred || input.interaction.replied) await input.interaction.editReply(sceneEdit(m));
      else await input.interaction.reply(sceneMessage(m));
      b.message = await input.interaction.fetchReply();
    } else {
      const channel = await getClient()?.channels.fetch(input.channelId);
      if (!channel?.isSendable()) throw new Error("channel not sendable");
      b.message = await channel.send(sceneMessage(m));
    }
    b.shown = m.scene;
  } catch (err) {
    recordError("battle board post", err);
    endRoom(b.code, "bot");
    cleanup(b);
    return { ok: false, error: c.common.error };
  }
  b.posted = true;
  if (b.dirty) scheduleEdit(b);
  void prepareScenes(b);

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

const memberVoiceChannel = (i: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction) => (i.member as GuildMember | null)?.voice?.channelId ?? null;

const canManage = (i: ButtonInteraction) => !!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild);

/** Open the setup form, in the person's own language. Reading aloud is offered when it can happen: the server allows it, speech works and they're in a voice channel. */
async function showForm(i: ChatInputCommandInteraction | ButtonInteraction, ctx: Ctx, guildId: string, o: { lesson?: string; reader?: string; last?: BattleSetup }) {
  const g = guildSettings(guildId);
  const speech = g.voice && g.speak && !!memberVoiceChannel(i) && (await ttsAvailable());
  return i.showModal(battleForm({ ...o, speech, readers: readersInScope(guildId), loc: ctx.loc }));
}

/** /battle [lesson] [reader]: the setup form. */
export async function onBattleCommand(i: ChatInputCommandInteraction, ctx: Ctx) {
  const { c } = ctx;
  if (!ctx.guildId) return i.reply(note("wrong", c.common.guildOnly, { ephemeral: true }));
  const lessonId = i.options.getString("lesson");
  const readerId = i.options.getString("reader");
  if (lessonId) {
    const l = scopedLesson(ctx.guildId, lessonId);
    if (!l) return i.reply(note("wrong", c.common.lessonNotFound, { ephemeral: true }));
    return showForm(i, ctx, ctx.guildId, { lesson: l.id });
  }
  if (!lessonsInScope(ctx.guildId, { readerId: readerId ?? undefined, limit: 1 }).length) return i.reply(note("wrong", c.common.noContent, { ephemeral: true }));
  return showForm(i, ctx, ctx.guildId, readerId ? { reader: readerId } : {});
}

/** The submitted setup form: the board is its reply. */
export async function onBattleModal(i: ModalSubmitInteraction, ctx: Ctx, args: string[]) {
  const { c } = ctx;
  if (args[0] !== "form") return;
  if (!ctx.guildId || !i.channelId) return i.reply(note("wrong", c.common.guildOnly, { ephemeral: true }));
  const setup = readSetup(args.slice(1), i.fields);
  // Checked again: the server's readers may have changed since the form opened.
  const lessonIds = lessonIdsFor(ctx.guildId, setup.source);
  if (!lessonIds.length) return i.reply(note("wrong", typeof setup.source === "object" && "lesson" in setup.source ? c.common.lessonNotFound : c.common.noContent, { ephemeral: true }));
  remember(lastSetups, `${ctx.guildId}:${ctx.me.discordId}`, setup);
  await i.deferReply();
  const res = await startBattle({
    guildId: ctx.guildId,
    channelId: i.channelId,
    host: ctx.me.participant,
    hostDiscordId: ctx.me.discordId,
    lessonIds,
    count: setup.count,
    seconds: setup.seconds,
    setup,
    voiceChannelId: memberVoiceChannel(i),
    interaction: i,
    hostPlays: true,
  });
  if (!res.ok) await failPrivately(i, res.error);
}

/** The full ranking, privately: a crown for the leader, the clicker in bold. */
function standings(c: Copy, title: string, ranking: Ranked[], me: string) {
  const lines = [`**${md(c.battle.standingsTitle(title))}**`];
  let size = lines[0]!.length;
  for (const p of ranking) {
    const name = md(clip(p.name, 32));
    const text = `${p.rank === 1 ? emo.txt("crown") : `\`${p.rank}.\``} ${p.id === me ? `**${name}** (${c.battle.you})` : name} · ${c.battle.points(p.score)}`;
    if (size + text.length > 3800) break;
    lines.push(text);
    size += text.length + 1;
  }
  return lines.join("\n");
}

export async function onBattleButton(i: ButtonInteraction, ctx: Ctx, args: string[]) {
  const [action, code, a, bArg] = args;
  const { c } = ctx;
  const say = (icon: Parameters<typeof note>[0], text: string) => i.reply(note(icon, text, { ephemeral: true }));
  if (action === "again") {
    // Anyone may: they host the new one. Their own last setup here, else this battle's.
    if (!ctx.guildId) return say("wrong", c.common.guildOnly);
    return showForm(i, ctx, ctx.guildId, { last: lastSetups.get(`${ctx.guildId}:${ctx.me.discordId}`) ?? setups.get(code!) });
  }
  const b = battles.get(code!);
  const room = getRoom(code!);
  if (!b || !room) return say("battle", c.battle.closed);
  const pid = ctx.me.participant.id;
  const isHost = room.hostId === pid || (b.hostDiscordId !== null && b.hostDiscordId === ctx.me.discordId);

  if (action === "join") {
    const res = joinRoom(code!, ctx.me.participant);
    if (!res.ok) return say("players", res.error === "ROOM_FULL" ? c.battle.full : c.battle.closed);
    return say("join", `${c.battle.joined}${ctx.me.userId ? "" : `\n-# ${c.common.linkHint(cmd("link"))}`}`);
  }
  if (action === "start" || action === "stop") {
    if (!isHost && !canManage(i)) return say("crown", c.battle.onlyHost(md(b.hostName)));
    if (action === "start") startRoom(code!);
    else endRoom(code!, "host");
    return i.deferUpdate();
  }
  if (action === "activity") {
    try {
      await i.launchActivity();
      logEvent("activity_open", { guildId: ctx.guildId, userId: ctx.me.discordId, detail: { from: "battle" } });
    } catch {
      return say("game", c.play.failed);
    }
    return;
  }
  if (action === "rank") {
    const ranking = (room.snapshot() as RoomMsg).players ?? [];
    return i.reply(sceneMessage({ scene: null, blocks: [standings(c, b.title, ranking, pid)] }, { ephemeral: true }));
  }
  if (action === "ans") {
    const index = Number(a);
    // The option's index in the question (true/false: 0 is Waar); the panel shows its place.
    const option = Number(bArg);
    // Late joiners play from the question they answer.
    if (!roomPlayers(code!).some((p) => p.id === pid)) joinRoom(code!, ctx.me.participant);
    const q = roomQuestion(code!, index);
    const player = b.players.get(pid) ?? { loc: ctx.loc, answers: new Map(), notice: null };
    player.loc = ctx.loc;
    b.players.set(pid, player);
    const shown = b.board.question;
    const ms = shown?.index === index ? Date.now() - shown.startedAt : 0;
    const res = submitAnswer(code!, pid, index, valueAt(q?.data.type ?? "mc", option));
    if (!res.ok) {
      const msg = res.error === "ALREADY_ANSWERED" ? c.battle.already : res.error === "TOO_LATE" ? c.battle.tooLate : c.battle.notNow;
      if (!b.panels.fresh(pid)) return say("timer", msg);
      player.notice = msg;
    } else {
      player.answers.set(index, { option: optionsOf(q?.data, c).ids.indexOf(option), ms, position: b.board.progress?.answered ?? 1 });
    }
    // The panel is drawn when it is sent: if this answer was the last one, it already shows the result.
    return b.panels.click(pid, i, () => panelBody(b, pid));
  }
  return i.deferUpdate();
}
