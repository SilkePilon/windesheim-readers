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

db.insert(schema.reader).values({ id: "r", title: "R", fileName: "r.pdf", status: "ready", published: true }).run();
db.insert(schema.lesson).values({ id: "l", readerId: "r", code: "1.1A", title: "L", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
for (let i = 0; i < 5; i++)
  db.insert(schema.question).values({ id: `q${i}`, lessonId: "l", type: "mc", prompt: `Q${i}`, data: { type: "mc", options: ["a", "b", "c", "d"], answer: 1, explanation: "" } }).run();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timeout");
    await wait(10);
  }
};

/** Every button custom id in a Components V2 message body (builders or plain JSON). */
function buttonIds(body: { components?: unknown[] }) {
  const ids: string[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (o.type === 2 && typeof o.custom_id === "string") ids.push(o.custom_id);
    Object.values(o).forEach(walk);
  };
  walk((body.components ?? []).map((c) => (typeof (c as { toJSON?: unknown }).toJSON === "function" ? (c as { toJSON(): unknown }).toJSON() : c)));
  return ids;
}

let code = "";
/** The room state when each board was sent, with its buttons. */
const boards: { state: string; ids: string[] }[] = [];
/** What Discord sends back for an edit: the message, its picture resolved to an attachment. */
const message = { components: [{ type: 12, items: [{ media: { url: "attachment://scene.png", attachment_id: "1" } }] }] };
const record = async (body: { components?: unknown[] }) => {
  boards.push({ state: code ? (battle.getRoom(code)?.state() ?? "gone") : "lobby", ids: buttonIds(body) });
  return message;
};
// The /battle command after deferReply: the board is its (edited) reply.
const command = { deferred: true, replied: false, reply: record, editReply: record, fetchReply: async () => ({ edit: record }) };

const host = { id: "discord:111", name: "Host", guest: true };
const player = { id: "discord:222", name: "Player", guest: true };
const ctxOf = (p: typeof host, discordId: string) => ({
  me: { discordId, userId: null, name: p.name, isAdmin: false, locale: null, participant: p },
  loc: "nl" as const,
  c: copy("nl"),
  guildId: "g1",
  guildLoc: "nl" as const,
});
const press = (customId: string) => {
  const notes: unknown[] = [];
  return { notes, i: { customId, memberPermissions: { has: () => false }, deferUpdate: async () => {}, reply: async (b: unknown) => void notes.push(b) } };
};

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
battle.startRoom(code);
await until(() => boards.some((b) => b.state === "question"));
out.questionHasStop = boards.find((b) => b.state === "question")!.ids.includes(stopId);

// Both answer: the reveal follows at once.
battle.submitAnswer(code, host.id, 0, 1);
battle.submitAnswer(code, player.id, 0, 0);
await until(() => boards.some((b) => b.state === "reveal"));
out.revealHasStop = boards.find((b) => b.state === "reveal")!.ids.includes(stopId);

// A player who isn't the host (and can't manage the server) can't stop it…
const byPlayer = press(stopId);
await onBattleButton(byPlayer.i as never, ctxOf(player, "222") as never, ["stop", code]);
out.playerRefused = battle.getRoom(code) !== null && byPlayer.notes.length === 1;

// …the host can, mid-game.
const byHost = press(stopId);
await onBattleButton(byHost.i as never, ctxOf(host, "111") as never, ["stop", code]);
out.hostStopped = battle.getRoom(code) === null;

// /battle without options opens the setup form; submitting it as it comes starts the battle.
// Discord gives more time to answer than the site (questions are read aloud).
type Form = { toJSON(): { custom_id: string; components: Record<string, any>[] } };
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
/** Each field's preselected value(s): what Submit sends when nothing is changed. */
const picked = new Map<string, string[]>(
  formJson.components.filter((c) => c.type === 18).map((c) => [c.component.custom_id, c.component.options.filter((o: { default?: boolean }) => o.default).map((o: { value: string }) => o.value)]),
);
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

console.log(JSON.stringify(out));
process.exit(0);
