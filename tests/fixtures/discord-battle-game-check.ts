// Run by tests/discord-battle.test.ts in its own process (temp DB, BATTLE_COUNTDOWN_MS=1500).
// A whole Discord battle through the real handler and engine: 20 players, a six-option
// question and a true/false one, the private "Jouw spel" panels, "Hele stand", the podium and
// "Nog een battle". The only stand-ins are Discord's interactions: they record every payload
// the bot sends. Prints one JSON result line.
type Json = Record<string, any>;

const { db, schema, runMigrations } = await import("../../server/db");
runMigrations();
// No avatar downloads: every player gets the initial circle.
globalThis.fetch = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
const battle = await import("../../server/live/battle");
const { startBattle, onBattleButton } = await import("../../server/discord/handlers/battle");
const { battleReviews } = await import("../../server/discord/review");
const { recentErrors } = await import("../../server/discord/events");
const { emo } = await import("../../server/discord/emoji");
const { copy } = await import("../../server/discord/i18n");
const { lobbyScene } = await import("../../server/discord/scenes");
// Draw once first: the redraw gap is measured between two boards, so a cold first drawing would shorten it.
await lobbyScene({ title: "Warm-up", chips: [], players: [], hostId: "", code: "WARM", site: "example.org", ready: false }, "nl");

db.insert(schema.reader).values({ id: "r", title: "Organisatie", fileName: "r.pdf", status: "ready", published: true }).run();
db.insert(schema.lesson).values({ id: "l", readerId: "r", code: "1.1A", title: "Bedrijfskunde", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
const six = ["Psychologie", "Economie", "Astronomie", "Sociologie", "Rechten", "De geschiedenis van de Nederlandse handelsgeest in de zeventiende eeuw en alles wat daarna kwam"];
db.insert(schema.question)
  .values([
    { id: "q6", lessonId: "l", type: "mc", prompt: "Welke discipline hoort NIET bij bedrijfskunde volgens de reader?", data: { type: "mc", options: six, answer: 2, explanation: "Astronomie gaat over hemellichamen; bedrijfskunde over organisaties." } },
    { id: "q4", lessonId: "l", type: "mc", prompt: "Wat is een stakeholder?", data: { type: "mc", options: ["Belanghebbende", "Aandeelhouder", "Klant", "Leverancier"], answer: 0, explanation: "" } },
    { id: "qtf", lessonId: "l", type: "tf", prompt: "Een organisatie is altijd een bedrijf.", data: { type: "tf", answer: false, explanation: "Ook scholen en verenigingen zijn organisaties." } },
  ])
  .run();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timeout: ${fn.toString()}`);
    await wait(10);
  }
};

// ---------- measuring payloads ----------

const errors: string[] = [];
const limits: Record<string, { components: number; chars: number }> = {};
const toJson = (p: { components?: unknown[] }): Json[] =>
  (p.components ?? []).map((c) => (typeof (c as { toJSON?: unknown }).toJSON === "function" ? (c as { toJSON(): Json }).toJSON() : (c as Json)));
/** Every component, nested ones too: what Discord counts against its 40. */
const flat = (list: Json[]): Json[] => list.flatMap((c) => [c, ...flat(c.components ?? []), ...(c.component ? flat([c.component]) : []), ...(c.accessory ? [c.accessory] : [])]);
/** The text Discord counts against its 4000: text displays, labels, picture descriptions. */
const chars = (all: Json[]) =>
  all.reduce((n, c) => n + (c.content?.length ?? 0) + (c.label?.length ?? 0) + (c.items ?? []).reduce((m: number, it: Json) => m + (it.description?.length ?? 0), 0), 0);
const textOf = (p: { components?: unknown[] }) => JSON.stringify(toJson(p));

function measure(kind: string, p: { components?: unknown[]; content?: string }) {
  try {
    const list = toJson(p);
    const all = flat(list);
    const l = (limits[kind] ??= { components: 0, chars: 0 });
    l.components = Math.max(l.components, all.length);
    l.chars = Math.max(l.chars, chars(all) + (p.content?.length ?? 0));
    return { list, all };
  } catch (err) {
    errors.push(`${kind}: ${String(err)}`);
    return { list: [] as Json[], all: [] as Json[] };
  }
}

// ---------- the board ----------

/** What Discord sends back for an edit: the message, its picture resolved to an attachment. */
const message = { components: [{ type: 12, items: [{ media: { url: "attachment://scene.png", attachment_id: "1" } }] }] };
let code = "";
const boards: { state: string; at: number; files: number | null; ids: string[]; list: Json[] }[] = [];
const onBoard = async (p: { components?: unknown[]; files?: unknown[] }) => {
  const state = code ? (battle.getRoom(code)?.state() ?? "gone") : "lobby";
  const { list, all } = measure(state, p);
  boards.push({ state, at: Date.now(), files: p.files ? p.files.length : null, ids: all.filter((c) => c.type === 2 && c.custom_id).map((c) => c.custom_id), list });
  return message;
};
const command = { deferred: true, replied: false, reply: onBoard, editReply: onBoard, fetchReply: async () => ({ edit: onBoard }) };

// ---------- players and their clicks ----------

const players = Array.from({ length: 20 }, (_, k) => ({ id: `discord:${100 + k}`, name: k ? `Speler ${k}` : "Host", guest: true }));
const host = players[0]!;
const p2 = players[1]!;
const ctxOf = (p: (typeof players)[number]) => ({
  me: { discordId: p.id.slice("discord:".length), userId: null, name: p.name, isAdmin: false, locale: null, participant: p },
  loc: "nl" as const,
  c: copy("nl"),
  guildId: "g1",
  guildLoc: "nl" as const,
});

/** A button click by `p`: records what the bot does with it. */
async function press(p: (typeof players)[number], kind: string, customId: string) {
  const calls: string[] = [];
  const payloads: Json[] = [];
  const i = {
    customId,
    channelId: "c1",
    member: { voice: { channelId: null } },
    memberPermissions: { has: () => false },
    deferred: false,
    replied: false,
    async reply(body: Json) {
      calls.push("reply");
      payloads.push(body);
      measure(kind, body);
      this.replied = true;
    },
    async deferUpdate() {
      calls.push("deferUpdate");
      this.deferred = true;
    },
    async editReply(body: Json) {
      calls.push("editReply");
      payloads.push(body);
      measure(kind, body);
      return message;
    },
    async followUp(body: Json) {
      calls.push("followUp");
      payloads.push(body);
      measure(kind, body);
      return { id: "f1" };
    },
    async showModal(modal: { toJSON(): Json }) {
      calls.push("showModal");
      payloads.push(modal.toJSON());
    },
  };
  await onBattleButton(i as never, ctxOf(p) as never, customId.split(":").slice(2));
  return { calls, payloads };
}

type Q = NonNullable<ReturnType<typeof battle.roomQuestion>>;
/** The button for the right answer: the option index (true/false shows [Waar, Niet waar]). */
const rightButton = (q: Q) => (q.data.type === "tf" ? (q.data.answer ? 0 : 1) : q.data.type === "mc" ? q.data.answer : -1);
const valueOf = (q: Q, button: number) => (q.data.type === "tf" ? button === 0 : button);

// ---------- the game ----------

const res = await startBattle({
  guildId: "g1",
  channelId: "c1",
  host,
  hostDiscordId: "100",
  lessonIds: ["l"],
  count: 5,
  seconds: 10,
  setup: { source: { lesson: "l" }, count: 5, seconds: 10, difficulty: "mixed", speak: false, lastDouble: true, showScoreboard: true },
  voiceChannelId: null,
  interaction: command as never,
  hostPlays: true,
});
if (!res.ok) throw new Error(res.error);
code = res.code;
const out: Record<string, any> = { keep: {}, panel: {}, mistakes: {} };

// The lobby fills up: the count changes in the text at once, the picture at most every 3 s.
for (const p of players.slice(1)) battle.joinRoom(code, p);
await until(() => boards.some((b) => b.state === "lobby" && b.files === null));
out.keep.textOnlyLobby = true;
await until(() => boards.filter((b) => b.state === "lobby" && b.files).length >= 2, 8000);
const pictures = boards.filter((b) => b.state === "lobby" && b.files);
out.keep.lobbyRedrawGapMs = pictures[1]!.at - pictures[0]!.at;

await press(host, "note", `wr:battle:start:${code}`);
await until(() => boards.some((b) => b.state === "question"));

// Question 1: the host answers right and Speler 1 wrong, by clicking; their panels open.
let q = battle.roomQuestion(code, 0)!;
let right = rightButton(q);
let wrong = right === 0 ? 1 : 0;
const hostFirst = await press(host, "panel", `wr:battle:ans:${code}:0:${right}`);
const p2First = await press(p2, "panel", `wr:battle:ans:${code}:0:${wrong}`);
// Two answers in: the counter changes, the picture stays.
await until(() => boards.some((b) => b.state === "question" && b.files === null));
out.keep.textOnlyQuestion = true;
// The rest answer from the site or the Activity: half of them right.
players.slice(2).forEach((p, k) => battle.submitAnswer(code, p.id, 0, valueOf(q, k % 2 ? wrong : right)));
await until(() => boards.some((b) => b.state === "reveal"));
out.mistakes.wrong = battleReviews.get(code, p2.id)?.items.length ?? null;
out.mistakes.right = battleReviews.get(code, host.id)?.items.length ?? null;
await until(() => hostFirst.calls.includes("editReply") && p2First.calls.includes("editReply"));
out.panel.revealText = textOf(hostFirst.payloads.at(-1)!);

// "Hele stand": everyone, privately.
const rank = await press(p2, "rank", `wr:battle:rank:${code}`);
const rankText = [rank.payloads[0]?.content ?? "", ...toJson(rank.payloads[0] ?? {}).filter((c) => c.type === 10).map((c) => c.content)].join("\n");
const rows = rankText.split("\n").filter((l) => l.includes("punten"));
out.rankList = { crownFirst: rows[0]?.startsWith(emo.txt("crown")) ?? false, players: rows.length };

// Question 2: the host clicks again (their panel is edited, no new message); Speler 1 sits it out.
battle.nextStep(code);
await until(() => boards.filter((b) => b.state === "question" && b.files).length >= 2);
q = battle.roomQuestion(code, 1)!;
const hostSecond = await press(host, "panel", `wr:battle:ans:${code}:1:${rightButton(q)}`);
out.panel.secondClick = hostSecond.calls;
players.slice(2).forEach((p) => battle.submitAnswer(code, p.id, 1, valueOf(q, rightButton(q))));
battle.nextStep(code); // the host reveals early
await until(() => boards.filter((b) => b.state === "reveal").length >= 2);

// Question 3 (double points): everyone right, then the podium.
battle.nextStep(code);
await until(() => boards.filter((b) => b.state === "question" && b.files).length >= 3);
q = battle.roomQuestion(code, 2)!;
right = rightButton(q);
for (const p of players) battle.submitAnswer(code, p.id, 2, valueOf(q, right));
await until(() => boards.filter((b) => b.state === "reveal").length >= 3);
battle.nextStep(code);
await until(() => boards.some((b) => b.state === "ended" && b.files));
await until(() => textOf(hostFirst.payloads.at(-1)!).includes(`wr:review:b:${code}`));
out.panel.firstClick = hostFirst.calls;
out.panel.endHasReview = true;
out.mistakes.afterGame = battleReviews.get(code, p2.id)?.items.length ?? null;
const end = boards.find((b) => b.state === "ended" && b.files)!;
out.endButtons = { review: end.ids.includes(`wr:review:b:${code}`), again: end.ids.includes(`wr:battle:again:${code}`) };

// "Nog een battle" by someone who didn't host: their own form, with this battle's settings.
const again = await press(p2, "note", `wr:battle:again:${code}`);
const modal = again.payloads[0]!;
const defaultsOf = (id: string) =>
  (modal.components as Json[]).find((c) => c.component?.custom_id === id)?.component.options.filter((o: Json) => o.default).map((o: Json) => o.value);
out.again = { form: modal.custom_id, seconds: defaultsOf("seconds"), extras: defaultsOf("extras") };

// ---------- the shape of every board ----------

const live = boards.filter((b) => ["lobby", "countdown", "question", "reveal", "ended"].includes(b.state));
const subtext = (b: (typeof boards)[number]) =>
  b.list.filter((c) => c.type === 10).reduce((n, c) => n + String(c.content).split("\n").filter((l) => l.startsWith("-# ")).length, 0);
out.shape = {
  pictureFirst: live.every((b) => b.list[0]?.type === 12),
  altOk: live.every((b) => {
    const alt = String(b.list[0]?.items?.[0]?.description ?? "");
    return alt.length > 0 && alt.length <= 1024;
  }),
  maxSubtext: Math.max(...live.map(subtext)),
};
out.answerButtons = [...new Set(boards.filter((b) => b.state === "question").map((b) => b.ids.filter((id) => id.startsWith(`wr:battle:ans:${code}:`)).length))].sort((a, b) => a - b);
out.stopOnLiveBoards = boards.filter((b) => ["lobby", "countdown", "question", "reveal"].includes(b.state)).every((b) => b.ids.includes(`wr:battle:stop:${code}`));
out.limits = limits;
out.errors = [...errors, ...recentErrors().map((e) => `${e.where}: ${e.message}`)];

console.log(JSON.stringify(out));
process.exit(0);
