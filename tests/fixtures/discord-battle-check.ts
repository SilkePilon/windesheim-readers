// Run by tests/discord-battle.test.ts in its own process (temp DB, BATTLE_COUNTDOWN_MS=50).
// Drives the transport-neutral battle engine the way the Discord bot and the Activity do:
// guests and a linked user, observers, auto-advance, one room per Activity instance.
// Prints one JSON result line.
import { eq } from "drizzle-orm";

const { db, schema, runMigrations } = await import("../../server/db");
runMigrations();
const battle = await import("../../server/live/battle");

db.insert(schema.user).values({ id: "u-linked", name: "Linked", email: "linked@student.windesheim.nl" }).run();
db.insert(schema.reader).values({ id: "r", title: "R", fileName: "r.pdf", status: "ready", published: true }).run();
db.insert(schema.reader).values({ id: "r-draft", title: "Draft", fileName: "d.pdf", status: "ready", published: false }).run();
db.insert(schema.lesson).values({ id: "l", readerId: "r", code: "1.1A", title: "L", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
db.insert(schema.lesson).values({ id: "ld", readerId: "r-draft", code: "9.9Z", title: "D", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
for (const lessonId of ["l", "ld"])
  for (let i = 0; i < 4; i++)
    db.insert(schema.question).values({ id: `${lessonId}-q${i}`, lessonId, type: "mc", prompt: `Q${i}`, data: { type: "mc", options: ["a", "b", "c", "d"], answer: 1, explanation: "" } }).run();

const guestA = { id: "discord:111", name: "Guest A", guest: true };
const guestB = { id: "discord:222", name: "Guest B", guest: true };
const linked = { id: "u-linked", name: "Linked", guest: false };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timeout");
    await wait(10);
  }
};

const out: Record<string, unknown> = {};

// Unpublished readers: refused for a guest host.
out.draftForGuest = await battle.createRoom({ host: guestA, hostPlays: true, lessonIds: ["ld"], count: 3 });

// A guest host (the Activity) whose room belongs to an instance; the bot is not a player.
const created = await battle.createRoom({ host: guestA, hostPlays: true, lessonIds: ["l"], count: 3, origin: "activity", autoAdvanceMs: 30, instanceId: "inst-1" });
if (!created.ok) throw new Error(created.error);
const code = created.room.code;
out.byInstance = battle.roomForInstance("inst-1")?.code === code;

const seen: string[] = [];
const sinkB: string[] = [];
const stop = battle.observeRoom(code, (m) => seen.push(m.t));
// Without a reading time, a question lasts exactly its answer time (default 20 s).
battle.observeRoom(code, (m) => m.t === "question" && m.index === 0 && (out.plainDuration = m.durationMs));
out.joinB = battle.joinRoom(code, guestB, { send: (d) => sinkB.push(JSON.parse(d).t) }).ok;
out.joinLinked = battle.joinRoom(code, linked).ok;
out.players = battle.roomPlayers(code).map((p) => [p.id, p.guest]);
out.answerInLobby = battle.submitAnswer(code, guestA.id, 0, 1);

battle.startRoom(code);
await until(() => battle.getRoom(code)?.state() === "question");
out.notInRoom = battle.submitAnswer(code, "discord:999", 0, 1);
out.badShape = battle.submitAnswer(code, guestA.id, 0, "one");
const right = battle.submitAnswer(code, guestA.id, 0, 1);
out.right = right.ok && right.correct && right.points > 0;
out.twice = battle.submitAnswer(code, guestA.id, 0, 2);
out.wrong = battle.submitAnswer(code, guestB.id, 0, 0);
// The last answer reveals at once; auto-advance then starts question 2 by itself.
battle.submitAnswer(code, linked.id, 0, 1);
out.revealedAtOnce = battle.getRoom(code)?.state() === "reveal";
out.question0 = battle.roomQuestion(code, 0)?.lessonId;
await until(() => battle.getRoom(code)?.state() === "question");

// Everyone answers the rest; the room runs to the end without host clicks.
for (let i = 1; i < 3; i++) {
  await until(() => battle.getRoom(code)?.state() === "question");
  for (const p of [guestA, guestB, linked]) battle.submitAnswer(code, p.id, i, 1);
  await until(() => battle.getRoom(code)?.state() !== "question");
}
await until(() => seen.includes("end"));
stop();
out.seenEnd = seen.includes("end") && seen.includes("reveal") && seen.includes("countdown");
out.sinkGotEnd = sinkB.includes("end");
out.ended = battle.getRoom(code)?.state();
out.instanceAfterEnd = battle.roomForInstance("inst-1");
// Guests leave no rows; the linked player gets one battle attempt and XP.
await wait(100);
out.attempts = db.select().from(schema.attempt).all().map((a) => a.userId);
out.xp = db.select().from(schema.xpEvent).where(eq(schema.xpEvent.userId, "u-linked")).all().length > 0;
out.guestXp = db.select().from(schema.xpEvent).all().filter((x) => x.userId.startsWith("discord:")).length;

// Ending a room early (the bot) closes it for everyone and frees the instance.
const second = await battle.createRoom({ host: guestB, hostPlays: false, lessonIds: ["l"], count: 3, instanceId: "inst-2" });
if (!second.ok) throw new Error(second.error);
const closed: unknown[] = [];
battle.observeRoom(second.room.code, (m) => m.t === "closed" && closed.push(m.reason));
out.hostNotPlayer = battle.roomPlayers(second.room.code).length;
battle.endRoom(second.room.code, "bot");
out.closed = closed;
out.secondGone = battle.getRoom(second.room.code) === null && battle.roomForInstance("inst-2") === null;

/** Answer as if `ms` had passed since the question started (the clock is held still for the answer). */
const realNow = Date.now;
const answerAt = (question: Record<string, unknown>, ms: number, answer: () => ReturnType<typeof battle.submitAnswer>) => {
  const startedAt = Number(question.endsAt) - Number(question.durationMs);
  Date.now = () => startedAt + ms;
  try {
    const res = answer();
    return res.ok ? res.points : res.error;
  } finally {
    Date.now = realNow;
  }
};

// Read aloud (Discord): each question gets its reading time on top of the answer time.
const asked: number[] = [];
const third = await battle.createRoom({
  host: guestA,
  hostPlays: true,
  lessonIds: ["l"],
  count: 3,
  settings: { questionSeconds: 10 },
  readingMs: (index: number) => (asked.push(index), 4_000),
});
if (!third.ok) throw new Error(third.error);
const questionMsgs: Record<string, unknown>[] = [];
battle.observeRoom(third.room.code, (m) => m.t === "question" && questionMsgs.push(m));
battle.joinRoom(third.room.code, guestB);
battle.joinRoom(third.room.code, linked);
battle.startRoom(third.room.code);
await until(() => questionMsgs.length > 0);
out.readingDuration = questionMsgs[0]!.durationMs;
out.readingAsked = asked;
// The speed bonus counts from the end of the reading over the answer time (10 s): during the
// reading (1 s in) and right after it (4 s) the whole bonus, 5 s after it half.
const q3 = questionMsgs[0]!;
out.readingPoints = [
  answerAt(q3, 1_000, () => battle.submitAnswer(third.room.code, guestA.id, 0, 1)),
  answerAt(q3, 4_000, () => battle.submitAnswer(third.room.code, guestB.id, 0, 1)),
  answerAt(q3, 9_000, () => battle.submitAnswer(third.room.code, linked.id, 0, 1)),
];
battle.endRoom(third.room.code, "bot");

// Without a reading (the site) nothing changes: the bonus runs over the answer time from the start.
const plain = await battle.createRoom({ host: guestA, hostPlays: true, lessonIds: ["l"], count: 3, settings: { questionSeconds: 10 } });
if (!plain.ok) throw new Error(plain.error);
const plainMsgs: Record<string, unknown>[] = [];
battle.observeRoom(plain.room.code, (m) => m.t === "question" && plainMsgs.push(m));
battle.joinRoom(plain.room.code, guestB);
battle.startRoom(plain.room.code);
await until(() => plainMsgs.length > 0);
out.plainPoints = [
  answerAt(plainMsgs[0]!, 2_500, () => battle.submitAnswer(plain.room.code, guestA.id, 0, 1)),
  answerAt(plainMsgs[0]!, 5_000, () => battle.submitAnswer(plain.room.code, guestB.id, 0, 1)),
];
battle.endRoom(plain.room.code, "bot");

// A reading time that can't be worked out: no extra time, and the error is logged.
const logged: string[] = [];
const realError = console.error;
console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
const broken = await battle.createRoom({
  host: guestA,
  hostPlays: true,
  lessonIds: ["l"],
  count: 3,
  settings: { questionSeconds: 10 },
  readingMs: () => {
    throw new Error("no speech");
  },
});
if (!broken.ok) throw new Error(broken.error);
const brokenMsgs: Record<string, unknown>[] = [];
battle.observeRoom(broken.room.code, (m) => m.t === "question" && brokenMsgs.push(m));
battle.startRoom(broken.room.code);
await until(() => brokenMsgs.length > 0);
console.error = realError;
out.brokenReading = { duration: brokenMsgs[0]!.durationMs, logged: logged.some((l) => l.includes("[battle] reading time failed") && l.includes("no speech")) };
battle.endRoom(broken.room.code, "bot");

console.log(JSON.stringify(out));
process.exit(0);
