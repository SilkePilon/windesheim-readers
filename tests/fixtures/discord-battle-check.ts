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
battle.startRoom(third.room.code);
await until(() => questionMsgs.length > 0);
out.readingDuration = questionMsgs[0]!.durationMs;
out.readingAsked = asked;
battle.endRoom(third.room.code, "bot");

console.log(JSON.stringify(out));
process.exit(0);
