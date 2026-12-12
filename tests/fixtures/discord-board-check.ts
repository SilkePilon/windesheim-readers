// Run by tests/discord-battle.test.ts in its own process (temp DB, BATTLE_COUNTDOWN_MS=50).
// Drives a Discord battle board through the real handler and battle engine. The only stand-in
// is the Discord interaction: it records the button ids of every board the bot sends.
// Prints one JSON result line.
const { db, schema, runMigrations } = await import("../../server/db");
runMigrations();
// No avatar downloads: every player gets the initial circle.
globalThis.fetch = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
const battle = await import("../../server/live/battle");
const { startBattle, onBattleButton, onBattleCommand, onBattleModal, liveBattles } = await import("../../server/discord/handlers/battle");
const { copy } = await import("../../server/discord/i18n");
const { emo } = await import("../../server/discord/emoji");
const { battleReviews } = await import("../../server/discord/review");

db.insert(schema.reader).values({ id: "r", title: "R", fileName: "r.pdf", status: "ready", published: true }).run();
db.insert(schema.lesson).values({ id: "l", readerId: "r", code: "1.1A", title: "L", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
// Eight options: more than there are answer shapes (six), and the right one is the eighth.
// Every question has the same prompt: the review must still keep each one apart.
const eight = ["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"];
for (let i = 0; i < 5; i++)
  db.insert(schema.question).values({ id: `q${i}`, lessonId: "l", type: "mc", prompt: "Welk woord?", data: { type: "mc", options: eight, answer: 7, explanation: "" } }).run();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timeout");
    await wait(10);
  }
};

type Body = { components?: unknown[]; content?: string };
/** Every component of a Components V2 message body (builders or plain JSON). */
function nodes(body: Body) {
  const out: Record<string, any>[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, any>;
    if (typeof o.type === "number") out.push(o);
    Object.values(o).forEach(walk);
  };
  walk((body.components ?? []).map((c) => (typeof (c as { toJSON?: unknown }).toJSON === "function" ? (c as { toJSON(): unknown }).toJSON() : c)));
  return out;
}
const buttonIds = (body: Body) => nodes(body).filter((o) => o.type === 2 && typeof o.custom_id === "string").map((o) => o.custom_id as string);
const textOf = (body: Body) => [body.content ?? "", ...nodes(body).filter((o) => o.type === 10).map((o) => String(o.content))].join("\n");

type Board = { state: string; ids: string[]; rows: number[]; answerEmoji: boolean; answers: { id: string; label: string; emoji: string }[]; alt: string; text: string };
/** What Discord sends back for an edit: the message, its picture resolved to an attachment. */
const message = { components: [{ type: 12, items: [{ media: { url: "attachment://scene.png", attachment_id: "1" } }] }] };
/** Records every board of a battle with the room state at that moment. */
const recorder = (list: Board[], codeOf: () => string) => async (body: Body) => {
  const all = nodes(body);
  list.push({
    state: codeOf() ? (battle.getRoom(codeOf())?.state() ?? "gone") : "lobby",
    ids: buttonIds(body),
    rows: all.filter((o) => o.type === 1).map((o) => (o.components ?? []).length),
    answerEmoji: all.filter((o) => o.type === 2 && String(o.custom_id).startsWith("wr:battle:ans:")).every((o) => !!o.emoji?.name),
    answers: all.filter((o) => o.type === 2 && String(o.custom_id).startsWith("wr:battle:ans:")).map((o) => ({ id: o.custom_id, label: o.label, emoji: o.emoji?.name ?? "" })),
    alt: String(all.find((o) => o.type === 12)?.items?.[0]?.description ?? ""),
    text: textOf(body),
  });
  return message;
};

let code = "";
const boards: Board[] = [];
const record = recorder(boards, () => code);
// The /battle command after deferReply: the board is its (edited) reply.
const command = { deferred: true, replied: false, reply: record, editReply: record, fetchReply: async () => ({ edit: record }) };

// Markdown in a name must show as typed.
const host = { id: "discord:111", name: "Host_*x*", guest: true };
const player = { id: "discord:222", name: "Player", guest: true };
const ctxOf = (p: typeof host, discordId: string) => ({
  me: { discordId, userId: null, name: p.name, isAdmin: false, locale: null, participant: p },
  loc: "nl" as const,
  c: copy("nl"),
  guildId: "g1",
  guildLoc: "nl" as const,
});
const press = (customId: string) => {
  const notes: Body[] = [];
  return { notes, i: { customId, memberPermissions: { has: () => false }, deferUpdate: async () => {}, reply: async (b: Body) => void notes.push(b) } };
};
/** Each player's "Jouw spel" panel, as the texts it showed. */
const panels = new Map<string, string[]>();
/** An answer click: the player's first one gets their panel as its reply, later ones edit it. */
async function answer(p: typeof host, discordId: string, battleCode: string, index: number, option: number) {
  const shown = panels.get(p.id) ?? [];
  panels.set(p.id, shown);
  const i = {
    customId: `wr:battle:ans:${battleCode}:${index}:${option}`,
    memberPermissions: { has: () => false },
    deferUpdate: async () => {},
    reply: async (b: Body) => void shown.push(textOf(b)),
    editReply: async (b: Body) => (shown.push(textOf(b)), {}),
  };
  await onBattleButton(i as never, ctxOf(p, discordId) as never, ["ans", battleCode, String(index), String(option)]);
}
const lastPanel = (p: typeof host) => panels.get(p.id)?.at(-1) ?? "";
/** The option a board's answer button sends, found by its label. */
const optionOf = (b: Board, label: string) => Number(b.answers.find((a) => a.label === label)?.id.split(":").pop() ?? -1);
const placeLine = copy("nl").battle.place(1).replace(/\d+e$/, ""); // "Je staat nu "

const res = await startBattle({
  guildId: "g1",
  channelId: "c1",
  host,
  hostDiscordId: "111",
  lessonIds: ["l"],
  count: 5,
  seconds: 10,
  voiceChannelId: null,
  interaction: command as never,
  hostPlays: true,
});
if (!res.ok) throw new Error(res.error);
code = res.code;
const stopId = `wr:battle:stop:${code}`;
const out: Record<string, unknown> = {};

battle.joinRoom(code, player);
out.hostNameEscaped = boards.some((b) => b.state === "lobby" && b.text.includes("Host\\_\\*x\\*") && !b.text.includes("Host_*x*"));
battle.startRoom(code);
await until(() => boards.some((b) => b.state === "question"));
out.questionHasStop = boards.find((b) => b.state === "question")!.ids.includes(stopId);
// A question board is one that shows the question's "Sluit <t:…:R>" line (a board recorded just as
// the room moved on can still show the lobby), whatever buttons it has.
const closesLine = new RegExp(copy("nl").battle.closes("<t:\\d+:R>"));
const questionBoards = () => boards.filter((b) => b.state === "question" && closesLine.test(b.text));
// The right answer (the eighth option) is on screen, in the last place with the star; its button sends option 7.
const firstQuestion = questionBoards()[0]!;
out.shownAnswers = firstQuestion.answers.map((a) => a.label);
out.rightButton = { option: optionOf(firstQuestion, "Hotel"), star: firstQuestion.answers.at(-1)?.emoji === emo.shapeBtn("star").name };

// Both answer with the buttons (each gets a panel): the reveal follows at once. The host picks the right one.
await answer(host, "111", code, 0, optionOf(firstQuestion, "Hotel"));
await answer(player, "222", code, 0, optionOf(firstQuestion, "Alfa"));
await until(() => boards.some((b) => b.state === "reveal"));
out.revealHasStop = boards.find((b) => b.state === "reveal")!.ids.includes(stopId);
// "Tussenstand" on (the default): the reveal offers the full standings and the panel says your place.
await until(() => lastPanel(host).includes("+"));
out.standings = { on: { rankButton: boards.find((b) => b.state === "reveal")!.ids.includes(`wr:battle:rank:${code}`), place: lastPanel(host).includes(placeLine) } };
// The reveal names the right answer; the player who missed it sees it with its shape, and so does their review.
const rightAlt = copy("nl").scenes.rightAnswer("Hotel");
await until(() => boards.some((b) => b.alt.includes(rightAlt)), 3000).catch(() => {});
out.revealNamesRight = boards.some((b) => b.alt.includes(rightAlt));
await until(() => lastPanel(player).includes("Helaas"));
out.playerSeesRight = lastPanel(player).includes(`${emo.shapeTxt("star")} **Hotel**`);
const firstReview = battleReviews.get(code, player.id)?.items[0];
out.reviewItem = firstReview && { given: firstReview.given, givenShape: firstReview.givenShape, right: firstReview.right, rightShape: firstReview.rightShape };

// The next question has the same prompt: the player's review keeps both mistakes.
battle.nextStep(code);
await until(() => boards.some((b) => b.state === "question" && b.answers.some((a) => a.id.startsWith(`wr:battle:ans:${code}:1:`))));
const secondQuestion = boards.find((b) => b.state === "question" && b.answers.some((a) => a.id.startsWith(`wr:battle:ans:${code}:1:`)))!;
await answer(host, "111", code, 1, optionOf(secondQuestion, "Hotel"));
await answer(player, "222", code, 1, optionOf(secondQuestion, "Bravo"));
await until(() => battle.getRoom(code)?.state() === "reveal");
out.reviewItems = battleReviews.get(code, player.id)?.items.map((m) => m.given);
// Eight options: one button per shape on every question board of both questions, at most five to a
// row, each with its shape.
out.questionsShown = new Set(questionBoards().flatMap((b) => b.answers.map((a) => a.id.split(":")[4]))).size;
out.answerButtons = questionBoards().length ? Math.min(...questionBoards().map((b) => b.ids.filter((id) => id.startsWith(`wr:battle:ans:${code}:`)).length)) : 0;
out.answerRowsOk = questionBoards().every((b) => b.rows.every((n) => n <= 5));
out.answerEmoji = questionBoards().every((b) => b.answerEmoji);

// A player who isn't the host (and can't manage the server) can't stop it…
const byPlayer = press(stopId);
await onBattleButton(byPlayer.i as never, ctxOf(player, "222") as never, ["stop", code]);
out.playerRefused = battle.getRoom(code) !== null && byPlayer.notes.length === 1;
out.refusalEscaped = String(byPlayer.notes[0]?.content).includes("Host\\_\\*x\\*");

// …the host can, mid-game.
const byHost = press(stopId);
await onBattleButton(byHost.i as never, ctxOf(host, "111") as never, ["stop", code]);
out.hostStopped = battle.getRoom(code) === null;

type Form = { toJSON(): { custom_id: string; components: Record<string, any>[] } };
/** Each field's preselected value(s): what Submit sends when nothing is changed. */
const defaultsOf = (form: Form) =>
  new Map<string, string[]>(
    form
      .toJSON()
      .components.filter((c) => c.type === 18)
      .map((c) => [c.component.custom_id, c.component.options.filter((o: { default?: boolean }) => o.default).map((o: { value: string }) => o.value)]),
  );

// That battle came from the site (no setup form): "Nog een battle" starts from its own lesson and settings,
// also for a player who never filled in the form here.
const again: { form?: Form } = {};
const againPress = { ...press(`wr:battle:again:${code}`).i, member: { voice: { channelId: null } }, showModal: async (m: Form) => void (again.form = m) };
await onBattleButton(againPress as never, ctxOf(player, "222") as never, ["again", code]);
if (!again.form) throw new Error("Nog een battle did not open the form");
const againDefaults = defaultsOf(again.form);
out.againFromSite = { form: again.form.toJSON().custom_id, count: againDefaults.get("count"), seconds: againDefaults.get("seconds"), difficulty: againDefaults.get("difficulty"), extras: againDefaults.get("extras") };

// /battle without options opens the setup form; submitting it as it comes starts the battle.
// Discord gives more time to answer than the site (questions are read aloud).
const shown: { form?: Form } = {};
const slash = {
  options: { getString: () => null },
  channelId: "c2",
  member: { voice: { channelId: null } },
  reply: record,
  showModal: async (m: Form) => void (shown.form = m),
};
const other = ctxOf({ id: "discord:333", name: "Other", guest: true }, "333");
await onBattleCommand(slash as never, other as never);
if (!shown.form) throw new Error("/battle did not open the form");
const formJson = shown.form.toJSON();
const picked = defaultsOf(shown.form);
const field = (id: string) => {
  const v = picked.get(id);
  if (!v) throw new Error(`no field ${id}`);
  return v;
};
const submit = {
  customId: formJson.custom_id,
  fields: { getRadioGroup: (id: string) => field(id)[0] ?? null, getCheckboxGroup: (id: string) => field(id), getStringSelectValues: (id: string) => field(id) },
  channelId: "c2",
  member: { voice: { channelId: null } },
  deferred: false,
  replied: false,
  async deferReply() {
    this.deferred = true;
  },
  reply: record,
  editReply: record,
  fetchReply: async () => ({ edit: record }),
};
await onBattleModal(submit as never, other as never, formJson.custom_id.split(":").slice(2));
const second = liveBattles().find((b) => b.channelId === "c2")!.code;
out.defaultSeconds = (battle.getRoom(second)!.snapshot().settings as { questionSeconds: number }).questionSeconds;
battle.endRoom(second, "bot");

// "Tussenstand" off: as on the site, places show only on the podium.
let quiet = "";
const quietBoards: Board[] = [];
const quietRecord = recorder(quietBoards, () => quiet);
const off = await startBattle({
  guildId: "g1",
  channelId: "c3",
  host,
  hostDiscordId: "111",
  lessonIds: ["l"],
  count: 5,
  seconds: 10,
  setup: { source: { lesson: "l" }, count: 5, seconds: 10, difficulty: "mixed", speak: false, lastDouble: false, showScoreboard: false },
  voiceChannelId: null,
  interaction: { deferred: true, replied: false, reply: quietRecord, editReply: quietRecord, fetchReply: async () => ({ edit: quietRecord }) } as never,
  hostPlays: true,
});
if (!off.ok) throw new Error(off.error);
quiet = off.code;
panels.clear();
battle.joinRoom(quiet, player);
battle.startRoom(quiet);
await until(() => quietBoards.some((b) => b.state === "question"));
await answer(host, "111", quiet, 0, 7);
await answer(player, "222", quiet, 0, 0);
await until(() => quietBoards.some((b) => b.state === "reveal"));
await until(() => lastPanel(host).includes("+"));
out.standings = {
  ...(out.standings as object),
  off: { rankButton: quietBoards.find((b) => b.state === "reveal")!.ids.includes(`wr:battle:rank:${quiet}`), place: lastPanel(host).includes(placeLine) },
};
battle.endRoom(quiet, "bot");

console.log(JSON.stringify(out));
process.exit(0);
