import type { WSContext } from "hono/ws";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { z } from "zod";
import { db, schema } from "../db";
import { checkAnswer, correctAnswer, explanationOf, publicQuestion, shuffle } from "../lib/answers";
import { awardXpOnly } from "../lib/game";
import { checkBadges } from "../lib/badges";
import { recordQuestEvent } from "../lib/quests";
import { displayName } from "../middleware";
import type { SessionUser } from "../auth";
import { XP, type BadgeId } from "../../shared/game";
import { env } from "../env";
import { RateLimiter } from "../lib/rate-limit";
import { BATTLE_LIMITS } from "../limits";
import { answerFor, battleMessage } from "../lib/input";
import { LIMITS } from "../../shared/limits";
import {
  DEFAULT_BATTLE_SETTINGS,
  DIFFICULTY_LEVEL,
  isDoubled,
  scoreAnswer,
  type BattleSettings,
} from "../../shared/battle";

const MAX_PLAYERS = 200;
/** "Get ready" countdown before the first question. Tests may shorten it outside production. */
const COUNTDOWN_MS = (!env.isProd && Number(process.env.BATTLE_COUNTDOWN_MS)) || 10_000;

type Q = typeof schema.question.$inferSelect;

/**
 * Who plays: a site user (`guest: false`, `id` is a user id) or a guest from Discord
 * (`guest: true`, `id` is `discord:<snowflake>`). Guests never get attempt, XP or badge rows.
 */
export interface Participant {
  id: string;
  name: string;
  guest: boolean;
  /** Site admins may battle on unpublished readers. */
  isAdmin?: boolean;
}

/** Anything that takes the JSON messages of one client: a websocket, or a test double. */
export interface Sink {
  send(data: string): void;
}

/** Where a room was started; Discord rooms run themselves (auto-advance). */
export type RoomOrigin = "site" | "discord" | "activity";

interface Player {
  id: string;
  name: string;
  guest: boolean;
  score: number;
  /** Score under the default rules (normal points, both bonuses): the stored attempt uses it (clamped to maxScore: a streak bonus can exceed 1000 per question). */
  baseScore: number;
  streak: number;
  sinks: Set<Sink>;
  answers: Map<number, { answer: unknown; at: number; correct: boolean; points: number }>;
}

export type RoomState = "lobby" | "countdown" | "question" | "reveal" | "ended";

interface Room {
  code: string;
  hostId: string;
  hostGuest: boolean;
  hostPlays: boolean;
  title: string;
  lessonIds: string[];
  /** Every mc/tf question of the chosen lessons; `questions` is picked from it. */
  pool: Q[];
  questions: Q[];
  /** Effective settings: `settings.count` is `wantedCount` capped by the questions available. */
  settings: BattleSettings;
  /** The host's last explicit count; restored when a difficulty with more questions comes back. */
  wantedCount: number;
  players: Map<string, Player>;
  hostSinks: Set<Sink>;
  /** In-process listeners (the Discord bot): every broadcast message, already parsed. */
  observers: Set<(msg: BattleEvent) => void>;
  origin: RoomOrigin;
  /** Reveal → next question by itself after this many ms (no host clicking "next"). */
  autoAdvanceMs: number | null;
  /** Discord Activity instance this room belongs to. */
  instanceId: string | null;
  /** Time to read a question aloud (the Discord bot in a call), added to its answer time. */
  readingMs: ((index: number) => number) | null;
  /** The reading time of the current question. */
  extraMs: number;
  state: RoomState;
  index: number;
  startedAt: number;
  countdownEndsAt: number;
  timer?: ReturnType<typeof setTimeout>;
  lastActivity: number;
}

/** A broadcast message (room, countdown, question, progress, reveal, end, closed). */
export type BattleEvent = { t: string } & Record<string, unknown>;

const rooms = new Map<string, Room>();
const roomsByInstance = new Map<string, string>();

function newCode() {
  for (;;) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    if (!rooms.has(code)) return code;
  }
}

// Clean up abandoned rooms. Listeners (the Discord bot) get "closed" so they leave voice too.
setInterval(() => {
  const cutoff = Date.now() - 1000 * 60 * 60;
  for (const [, r] of rooms)
    if (r.lastActivity < cutoff) {
      if (r.state !== "ended") broadcast(r, { t: "closed", reason: "idle" });
      closeRoom(r);
    }
}, 60_000).unref?.();

function closeRoom(r: Room) {
  clearTimeout(r.timer);
  // A later timer must not delete a newer room that reused the code.
  if (rooms.get(r.code) === r) rooms.delete(r.code);
  if (r.instanceId && roomsByInstance.get(r.instanceId) === r.code) roomsByInstance.delete(r.instanceId);
}

const send = (ws: Sink, msg: unknown) => {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    /* socket gone */
  }
};

function broadcast(r: Room, msg: BattleEvent) {
  for (const ws of r.hostSinks) send(ws, msg);
  for (const p of r.players.values()) for (const ws of p.sinks) send(ws, msg);
  for (const fn of r.observers) {
    try {
      fn(msg);
    } catch (err) {
      console.error("[battle] observer failed", err);
    }
  }
}

/** Pool questions at the given difficulty. */
function matching(pool: Q[], difficulty: BattleSettings["difficulty"]): Q[] {
  const level = DIFFICULTY_LEVEL[difficulty];
  return level === null ? pool : pool.filter((q) => q.difficulty === level);
}

const questionMs = (r: Room) => r.settings.questionSeconds * 1000 + r.extraMs;

function ranking(r: Room) {
  return [...r.players.values()]
    .sort((a, b) => b.score - a.score)
    .map((p, i) => ({ rank: i + 1, id: p.id, name: p.name, score: p.score, streak: p.streak }));
}

function roomState(r: Room): BattleEvent {
  return {
    t: "room",
    code: r.code,
    title: r.title,
    hostId: r.hostId,
    state: r.state,
    index: r.index,
    total: r.questions.length,
    settings: r.settings,
    /** Questions in the pool at the current difficulty: the most `count` can be. */
    available: matching(r.pool, r.settings.difficulty).length,
    wantedCount: r.wantedCount,
    players: ranking(r),
  };
}

function currentQuestionMsg(r: Room): BattleEvent {
  const q = r.questions[r.index]!;
  return {
    t: "question",
    index: r.index,
    total: r.questions.length,
    question: publicQuestion(q),
    endsAt: r.startedAt + questionMs(r),
    durationMs: questionMs(r),
    doubled: isDoubled(r.settings, r.index + 1 >= r.questions.length),
    // Lets clients correct for their own clock being off.
    serverNow: Date.now(),
  };
}

function countdownMsg(r: Room): BattleEvent {
  return { t: "countdown", endsAt: r.countdownEndsAt, durationMs: COUNTDOWN_MS, serverNow: Date.now() };
}

function startCountdown(r: Room) {
  r.state = "countdown";
  r.countdownEndsAt = Date.now() + COUNTDOWN_MS;
  broadcast(r, countdownMsg(r));
  broadcast(r, roomState(r));
  clearTimeout(r.timer);
  r.timer = setTimeout(() => {
    if (r.state !== "countdown") return;
    r.index = 0;
    startQuestion(r);
  }, COUNTDOWN_MS);
}

function answeredCount(r: Room) {
  return [...r.players.values()].filter((x) => x.answers.has(r.index)).length;
}

function readingTime(r: Room) {
  try {
    return Math.max(0, Math.round(r.readingMs?.(r.index) ?? 0));
  } catch (err) {
    console.error("[battle] reading time failed", err);
    return 0;
  }
}

function startQuestion(r: Room) {
  r.state = "question";
  r.extraMs = readingTime(r);
  r.startedAt = Date.now();
  r.lastActivity = Date.now();
  broadcast(r, currentQuestionMsg(r));
  broadcast(r, roomState(r));
  clearTimeout(r.timer);
  r.timer = setTimeout(() => reveal(r), questionMs(r) + 300);
}

function reveal(r: Room) {
  if (r.state !== "question") return;
  clearTimeout(r.timer);
  r.state = "reveal";
  const q = r.questions[r.index]!;
  for (const p of r.players.values()) if (!p.answers.has(r.index)) p.streak = 0;
  const counts: Record<string, number> = {};
  for (const p of r.players.values()) {
    const a = p.answers.get(r.index);
    if (a) counts[JSON.stringify(a.answer)] = (counts[JSON.stringify(a.answer)] ?? 0) + 1;
  }
  broadcast(r, {
    t: "reveal",
    index: r.index,
    correctAnswer: correctAnswer(q.data),
    explanation: explanationOf(q.data),
    counts,
    results: Object.fromEntries([...r.players.values()].map((p) => [p.id, p.answers.get(r.index) ?? null])),
    ranking: ranking(r),
  });
  broadcast(r, roomState(r));
  if (r.autoAdvanceMs != null) r.timer = setTimeout(() => advance(r), r.autoAdvanceMs);
}

/** Host "next": reveal early during a question, or go to the next question (or the end) after a reveal. */
function advance(r: Room) {
  if (r.state === "question") return reveal(r);
  if (r.state === "reveal") {
    if (r.index + 1 >= r.questions.length) return void end(r);
    r.index++;
    return startQuestion(r);
  }
}

async function end(r: Room) {
  clearTimeout(r.timer);
  r.state = "ended";
  // Placement XP and the winner badge follow the podium (everyone played the same settings).
  const rank = ranking(r);
  const xpById: Record<string, number> = {};
  const badgesById: Record<string, BadgeId[]> = {};
  for (const p of rank) {
    if (r.players.size < 2 && p.score === 0) continue;
    const player = r.players.get(p.id);
    // Guests play for fun: no rows tied to site users.
    if (!player || player.guest) continue;
    const placeXp = r.players.size >= 2 ? (XP.battlePlace[p.rank - 1] ?? 0) : 0;
    const amount = placeXp + XP.battleParticipation;
    xpById[p.id] = amount;
    // The attempt first: the battle badges count it. A podium win needs 3+ players and is
    // stored as reason "battle_win" (wins and win streaks are counted from it).
    await db
      .insert(schema.attempt)
      .values({ id: nanoid(), userId: p.id, lessonId: r.lessonIds[0] ?? null, kind: "battle", score: Math.min(player.baseScore, r.questions.length * 1000), maxScore: r.questions.length * 1000 })
      .catch(() => {});
    const won = p.rank === 1 && r.players.size >= 3;
    const perfect = r.questions.length >= 5 && r.questions.every((_, i) => player.answers.get(i)?.correct === true);
    const got = new Set<BadgeId>();
    await awardXpOnly(p.id, amount, won ? "battle_win" : "battle")
      .then(async (res) => {
        const q = await recordQuestEvent(p.id, { kind: "xp", amount, reason: "battle" });
        q.newBadges.forEach((b) => got.add(b));
        (await checkBadges(p.id, ["xp", "battle"], { ...res.badgeCtx, battle: { perfect } })).forEach((b) => got.add(b));
      })
      .catch((err) => console.error("[battle] awarding XP/badges failed", err));
    if (got.size) badgesById[p.id] = [...got];
  }
  // Hosting a battle that is played to the end (2+ players) earns the host a badge.
  if (r.players.size >= 2 && !r.hostGuest) {
    const hosted = await checkBadges(r.hostId, ["battle_host"]).catch(() => [] as BadgeId[]);
    if (hosted.length) badgesById[r.hostId] = [...(badgesById[r.hostId] ?? []), ...hosted];
  }
  broadcast(r, { t: "end", ranking: rank, xp: xpById, badges: badgesById });
  broadcast(r, roomState(r));
  setTimeout(() => closeRoom(r), 10 * 60_000);
}

// ---------- programmatic API (the Discord bot, the Activity, the websocket below) ----------

export type BattleError =
  | "NO_LESSONS"
  | "NOT_ENOUGH_QUESTIONS"
  | "ROOM_NOT_FOUND"
  | "ROOM_ENDED"
  | "ROOM_FULL"
  | "NOT_IN_ROOM"
  | "BAD_MESSAGE";

export type Result<T = void> = ({ ok: true } & (T extends void ? unknown : { value: T })) | { ok: false; error: BattleError };

/** Live handle on a room: what the bot needs to render and drive it. */
export interface RoomHandle {
  code: string;
  title: string;
  hostId: string;
  origin: RoomOrigin;
  state: () => RoomState;
  snapshot: () => BattleEvent;
}

const handle = (r: Room): RoomHandle => ({
  code: r.code,
  title: r.title,
  hostId: r.hostId,
  origin: r.origin,
  state: () => r.state,
  snapshot: () => roomState(r),
});

const live = (code: string) => rooms.get(code) ?? null;

function addPlayer(r: Room, who: Participant, sink?: Sink): BattleError | null {
  let p = r.players.get(who.id);
  if (!p) {
    if (r.players.size >= MAX_PLAYERS) return "ROOM_FULL";
    p = { id: who.id, name: who.name, guest: who.guest, score: 0, baseScore: 0, streak: 0, sinks: new Set(), answers: new Map() };
    r.players.set(who.id, p);
  }
  if (sink) p.sinks.add(sink);
  return null;
}

export interface CreateRoomOptions {
  host: Participant;
  hostPlays: boolean;
  lessonIds: string[];
  count: number;
  settings?: Partial<BattleSettings>;
  origin?: RoomOrigin;
  autoAdvanceMs?: number | null;
  instanceId?: string | null;
  /** The host's own connection, if any. */
  sink?: Sink;
  /**
   * Extra time per question while it is read aloud (the Discord bot in a voice call), so the
   * answer time starts after the reading. Asked when each question starts.
   */
  readingMs?: (index: number) => number;
}

/** Create a lobby for the given lessons (published ones, or any for admins). */
export async function createRoom(o: CreateRoomOptions): Promise<{ ok: true; room: RoomHandle } | { ok: false; error: BattleError }> {
  const lessons = await db
    .select({ id: schema.lesson.id, code: schema.lesson.code, published: schema.reader.published })
    .from(schema.lesson)
    .innerJoin(schema.reader, eq(schema.reader.id, schema.lesson.readerId))
    .where(inArray(schema.lesson.id, o.lessonIds));
  const allowed = lessons.filter((l) => l.published || o.host.isAdmin);
  if (!allowed.length) return { ok: false, error: "NO_LESSONS" };
  const qs = await db
    .select()
    .from(schema.question)
    .where(and(inArray(schema.question.lessonId, allowed.map((l) => l.id)), inArray(schema.question.type, ["mc", "tf"])));
  if (qs.length < 3) return { ok: false, error: "NOT_ENOUGH_QUESTIONS" };
  const settings: BattleSettings = { ...DEFAULT_BATTLE_SETTINGS, ...o.settings };
  const pool = matching(qs, settings.difficulty).length >= 3 ? matching(qs, settings.difficulty) : qs;
  if (pool === qs) settings.difficulty = "mixed";
  const r: Room = {
    code: newCode(),
    hostId: o.host.id,
    hostGuest: o.host.guest,
    hostPlays: o.hostPlays,
    title: allowed.map((l) => l.code).join(", "),
    lessonIds: allowed.map((l) => l.id),
    pool: qs,
    questions: shuffle(pool).slice(0, o.count),
    // Never more than there are.
    settings: { ...settings, count: Math.min(o.count, pool.length) },
    wantedCount: o.count,
    players: new Map(),
    hostSinks: new Set(o.sink ? [o.sink] : []),
    observers: new Set(),
    origin: o.origin ?? "site",
    autoAdvanceMs: o.autoAdvanceMs ?? null,
    instanceId: o.instanceId ?? null,
    readingMs: o.readingMs ?? null,
    extraMs: 0,
    state: "lobby",
    index: -1,
    startedAt: 0,
    countdownEndsAt: 0,
    lastActivity: Date.now(),
  };
  rooms.set(r.code, r);
  if (r.instanceId) roomsByInstance.set(r.instanceId, r.code);
  if (r.hostPlays) addPlayer(r, o.host, o.sink);
  broadcast(r, roomState(r));
  return { ok: true, room: handle(r) };
}

/** Join as a player (the host only re-attaches). `sink` gets the live messages. */
export function joinRoom(code: string, who: Participant, sink?: Sink): { ok: true; room: RoomHandle } | { ok: false; error: BattleError } {
  const r = live(code);
  if (!r) return { ok: false, error: "ROOM_NOT_FOUND" };
  if (r.state === "ended") return { ok: false, error: "ROOM_ENDED" };
  if (r.hostId === who.id && sink) r.hostSinks.add(sink);
  if (r.hostId !== who.id || r.hostPlays) {
    const err = addPlayer(r, who, sink);
    if (err) return { ok: false, error: err };
  }
  r.lastActivity = Date.now();
  broadcast(r, roomState(r));
  if (sink && r.state === "countdown") send(sink, countdownMsg(r));
  if (sink && r.state === "question") send(sink, currentQuestionMsg(r));
  return { ok: true, room: handle(r) };
}

/** Remove a player (a walk-out). The host stays host. */
export function leaveRoom(code: string, playerId: string) {
  const r = live(code);
  if (!r) return;
  const p = r.players.get(playerId);
  if (!p || playerId === r.hostId) return;
  r.players.delete(playerId);
  broadcast(r, roomState(r));
  // The rest may all have answered already.
  if (r.state === "question" && r.players.size > 0 && answeredCount(r) >= r.players.size) reveal(r);
}

export type AnswerResult =
  | { ok: true; correct: boolean; points: number }
  | { ok: false; error: "NOT_IN_ROOM" | "NOT_PLAYING" | "ALREADY_ANSWERED" | "TOO_LATE" | "BAD_MESSAGE" };

/** One answer to the current question; the first answer counts. */
export function submitAnswer(code: string, playerId: string, index: number, answer: unknown): AnswerResult {
  const r = live(code);
  if (!r) return { ok: false, error: "NOT_IN_ROOM" };
  if (r.state !== "question" || index !== r.index) return { ok: false, error: "NOT_PLAYING" };
  const p = r.players.get(playerId);
  if (!p) return { ok: false, error: "NOT_IN_ROOM" };
  if (p.answers.has(r.index)) return { ok: false, error: "ALREADY_ANSWERED" };
  const q = r.questions[r.index]!;
  // The exact shape for this question (a number for mc, a boolean for tf).
  if (!answerFor(q.data.type).safeParse(answer).success) return { ok: false, error: "BAD_MESSAGE" };
  const correct = checkAnswer(q.data, answer);
  const elapsed = Date.now() - r.startedAt;
  if (elapsed > questionMs(r) + 500) return { ok: false, error: "TOO_LATE" };
  r.lastActivity = Date.now();
  p.streak = correct ? p.streak + 1 : 0;
  // The speed bonus runs over the answer time only, from the end of the reading aloud: an answer
  // during the reading gets all of it. Without a reading (the site) this is the time from the start.
  const answerMs = r.settings.questionSeconds * 1000;
  const scoring = { correct, msLeft: answerMs - Math.max(0, elapsed - r.extraMs), totalMs: answerMs, streak: p.streak, isLast: r.index + 1 >= r.questions.length };
  const points = scoreAnswer({ ...scoring, settings: r.settings });
  p.score += points;
  p.baseScore += scoreAnswer({ ...scoring, settings: DEFAULT_BATTLE_SETTINGS });
  p.answers.set(r.index, { answer, at: elapsed, correct, points });
  for (const s of p.sinks) send(s, { t: "answered", index: r.index });
  const answered = answeredCount(r);
  broadcast(r, { t: "progress", answered, total: r.players.size });
  if (answered >= r.players.size) reveal(r);
  return { ok: true, correct, points };
}

/** Host controls. Each is a no-op in the wrong state. */
export function startRoom(code: string) {
  const r = live(code);
  if (r && r.state === "lobby") startCountdown(r);
}
export function nextStep(code: string) {
  const r = live(code);
  if (r) advance(r);
}
/** The host ends the battle for everyone. An aborted battle awards no XP. */
export function endRoom(code: string, reason: "host" | "bot" = "host") {
  const r = live(code);
  if (!r) return;
  broadcast(r, { t: "closed", reason });
  closeRoom(r);
}

/** Lobby only. A new count or difficulty re-picks the questions. */
export function updateSettings(code: string, patch: Partial<BattleSettings>): BattleError | null {
  const r = live(code);
  if (!r || r.state !== "lobby") return null;
  const next: BattleSettings = { ...r.settings, ...patch };
  const wanted = patch.count ?? r.wantedCount;
  if (patch.count !== undefined || next.difficulty !== r.settings.difficulty) {
    const pool = matching(r.pool, next.difficulty);
    if (pool.length < 3) return "NOT_ENOUGH_QUESTIONS";
    next.count = Math.min(wanted, pool.length);
    r.questions = shuffle(pool).slice(0, next.count);
  }
  r.wantedCount = wanted;
  r.settings = next;
  broadcast(r, roomState(r));
  return null;
}

/** Listen to every broadcast of a room; returns the unsubscribe. */
export function observeRoom(code: string, fn: (msg: BattleEvent) => void): () => void {
  const r = live(code);
  if (!r) return () => {};
  r.observers.add(fn);
  return () => r.observers.delete(fn);
}

export const roomForInstance = (instanceId: string) => {
  const code = roomsByInstance.get(instanceId);
  const r = code ? live(code) : null;
  return r && r.state !== "ended" ? handle(r) : null;
};

export const getRoom = (code: string) => {
  const r = live(code);
  return r ? handle(r) : null;
};

/** The full question (with its answer) at an index of a live room, for narration and reveal cards. */
export function roomQuestion(code: string, index: number) {
  const r = live(code);
  return r?.questions[index] ?? null;
}

/** Players of a live room with their answer to a question (for the bot's per-player feedback). */
export function roomPlayers(code: string) {
  const r = live(code);
  return r ? [...r.players.values()].map((p) => ({ id: p.id, name: p.name, guest: p.guest, score: p.score, streak: p.streak })) : [];
}

// ---------- the websocket protocol ----------

/** Client messages (server/lib/input.ts): strict, size-capped, answers typed per question. */
const clientMsg = battleMessage;

// Per user, across connections: creating rooms, and joining (guards the 6-digit codes).
const createLimiter = new RateLimiter(BATTLE_LIMITS.create);
const joinLimiter = new RateLimiter(BATTLE_LIMITS.join);

/**
 * Message flood guard for one connection: true when this message may be handled. Messages
 * over the cap are dropped; a connection that keeps overflowing is closed with 4429.
 */
export function messageGuard(now: () => number = Date.now) {
  const { messages, strikes: maxStrikes, strikeWindowMs } = BATTLE_LIMITS;
  let windowStart = 0;
  let count = 0;
  let struckThisWindow = false;
  let strikes: number[] = [];
  return (ws: Pick<WSContext, "close">): boolean => {
    if (env.rateLimitDisabled) return true;
    const t = now();
    if (t - windowStart >= messages.windowMs) {
      windowStart = t;
      count = 0;
      struckThisWindow = false;
    }
    if (++count <= messages.limit) return true;
    if (!struckThisWindow) {
      struckThisWindow = true;
      strikes = [...strikes.filter((s) => t - s < strikeWindowMs), t];
      if (strikes.length >= maxStrikes) ws.close(4429, "rate limited");
    }
    return false;
  };
}

/** A site user as a battle participant. */
export const siteParticipant = (user: SessionUser): Participant => ({
  id: user.id,
  name: displayName({ nickname: user.nickname ?? null, name: user.name, email: user.email }),
  guest: false,
  isAdmin: user.role === "admin",
});

type Socket = Sink & Pick<WSContext, "close">;

/** One instance per websocket connection of a site user. */
export function battleConnection(user: SessionUser) {
  return participantConnection(siteParticipant(user));
}

/**
 * One instance per websocket connection. `instance` binds the connection to a Discord
 * Activity instance: creating makes the instance's room, and there is one room per instance.
 */
export function participantConnection(me: Participant, instance?: { instanceId: string; allowedLessonIds?: (ids: string[]) => Promise<string[]> }) {
  let room: Room | null = null;
  const allowMessage = messageGuard();
  const limited = (ws: Sink, limiter: RateLimiter) => {
    if (env.rateLimitDisabled) return false;
    const r = limiter.hit(me.id);
    if (r.ok) return false;
    send(ws, { t: "error", error: "RATE_LIMITED", retryAfter: Math.ceil(r.retryAfterMs / 1000) });
    return true;
  };

  return {
    async onMessage(raw: string, ws: Socket) {
      if (!allowMessage(ws)) return;
      // Cheap size check before parsing (UTF-16 length ≤ bytes, so check both bounds).
      if (raw.length > LIMITS.battleMessage.max || Buffer.byteLength(raw) > LIMITS.battleMessage.max)
        return send(ws, { t: "error", error: "MESSAGE_TOO_LARGE" });
      let msg: z.infer<typeof clientMsg>;
      try {
        msg = clientMsg.parse(JSON.parse(raw));
      } catch {
        return send(ws, { t: "error", error: "BAD_MESSAGE" });
      }

      if (msg.t === "create") {
        if (limited(ws, createLimiter)) return;
        // An Activity instance has one room: a second "create" joins the existing one.
        if (instance) {
          const existing = roomForInstance(instance.instanceId);
          if (existing) {
            const res = joinRoom(existing.code, me, ws);
            if (!res.ok) return send(ws, { t: "error", error: res.error });
            room = rooms.get(existing.code) ?? null;
            return;
          }
        }
        const lessonIds = instance?.allowedLessonIds ? await instance.allowedLessonIds(msg.lessonIds) : msg.lessonIds;
        const res = await createRoom({
          host: me,
          hostPlays: msg.hostPlays,
          lessonIds,
          count: msg.count,
          sink: ws,
          origin: instance ? "activity" : "site",
          instanceId: instance?.instanceId ?? null,
        });
        if (!res.ok) return send(ws, { t: "error", error: res.error });
        room = rooms.get(res.room.code) ?? null;
        return;
      }

      if (msg.t === "join") {
        if (limited(ws, joinLimiter)) return;
        const res = joinRoom(msg.code, me, ws);
        if (!res.ok) return send(ws, { t: "error", error: res.error });
        room = rooms.get(msg.code) ?? null;
        return;
      }

      const r = room;
      // A room the host ended (or that timed out) is gone, even if this connection still points at it.
      if (!r || rooms.get(r.code) !== r) {
        room = null;
        return send(ws, { t: "error", error: "NOT_IN_ROOM" });
      }
      r.lastActivity = Date.now();
      const isHost = r.hostId === me.id;

      if (msg.t === "start" && isHost) return startRoom(r.code);

      // Lobby only, host only. The count is the host's wanted count capped by what the pool
      // holds at that difficulty (so it can be under COUNT_MIN), and goes back up when a
      // fuller difficulty is picked.
      if (msg.t === "settings") {
        if (!isHost) return;
        const err = updateSettings(r.code, msg.settings);
        if (err) send(ws, { t: "error", error: err });
        return;
      }

      if (msg.t === "end" && isHost) {
        endRoom(r.code, "host");
        room = null;
        return;
      }

      // A player walks out: they're removed from the room (and its ranking).
      if (msg.t === "leave") {
        room = null;
        r.hostSinks.delete(ws);
        const p = r.players.get(me.id);
        if (p && !isHost) leaveRoom(r.code, me.id);
        else p?.sinks.delete(ws);
        return;
      }

      if (msg.t === "next" && isHost) return nextStep(r.code);

      if (msg.t === "kick" && isHost && msg.playerId !== me.id) {
        const p = r.players.get(msg.playerId);
        if (p) {
          for (const s of p.sinks) send(s, { t: "kicked" });
          r.players.delete(msg.playerId);
          broadcast(r, roomState(r));
        }
        return;
      }

      if (msg.t === "answer") {
        const res = submitAnswer(r.code, me.id, msg.index, msg.answer);
        if (!res.ok && res.error === "BAD_MESSAGE") send(ws, { t: "error", error: "BAD_MESSAGE" });
      }
    },

    onClose(ws: Sink) {
      const r = room;
      if (!r) return;
      r.hostSinks.delete(ws);
      const p = r.players.get(me.id);
      p?.sinks.delete(ws);
      // In the lobby, leaving removes you; during a game your score stays.
      if (p && p.sinks.size === 0 && (r.state === "lobby" || r.state === "countdown") && me.id !== r.hostId) {
        r.players.delete(me.id);
        broadcast(r, roomState(r));
      }
    },
  };
}

/**
 * Read-only snapshot of a live room for link previews (server/og). Counts and settings only:
 * never player names, ids, scores or answers. `hostId` lets the caller look up the host's
 * display name. Null when the code isn't a live room.
 */
export interface BattlePreview {
  code: string;
  status: "lobby" | "playing" | "ended";
  hostId: string;
  lessonIds: string[];
  playerCount: number;
  settings: Pick<BattleSettings, "count" | "questionSeconds" | "points" | "difficulty">;
}

export function battlePreview(code: string): BattlePreview | null {
  const r = rooms.get(code);
  if (!r) return null;
  const { count, questionSeconds, points, difficulty } = r.settings;
  return {
    code: r.code,
    status: r.state === "lobby" ? "lobby" : r.state === "ended" ? "ended" : "playing",
    hostId: r.hostId,
    lessonIds: [...r.lessonIds],
    playerCount: r.players.size,
    settings: { count, questionSeconds, points, difficulty },
  };
}
