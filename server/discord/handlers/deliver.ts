// Sends a picture message within Discord's 3 s window: normally one call, and when the
// render takes longer than ~2.5 s the click is acknowledged first and the message edited in.
import { MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction, type MessageEditOptions, type ModalSubmitInteraction } from "discord.js";
import { note, sceneEdit, sceneMessage, type SceneMessage } from "../ui";

const SLOW_MS = 2500;
type Replyable = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

/**
 * What is left of SLOW_MS since Discord created the interaction: work before `deliver` (saving
 * an answer, awarding XP) uses up the same 3 s. Never more than SLOW_MS (a clock that is off
 * gives the full SLOW_MS, as does an interaction without a timestamp).
 */
function budget(i: Replyable) {
  const age = Date.now() - i.createdTimestamp;
  return Number.isFinite(age) ? Math.min(SLOW_MS, Math.max(0, SLOW_MS - age)) : SLOW_MS;
}

/**
 * `update`: replace the message the button sits on; `reply`: a new ephemeral message
 * (a slash command, a button that opens something new, a modal that did not come from a message).
 */
export async function deliver(i: Replyable, mode: "update" | "reply", build: () => Promise<SceneMessage>) {
  const pending = build();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fast = await Promise.race([pending, new Promise<null>((r) => (timer = setTimeout(() => r(null), budget(i))))]);
  clearTimeout(timer);
  if (fast) return mode === "update" ? (i as ButtonInteraction).update(sceneEdit(fast)) : i.reply(sceneMessage(fast, { ephemeral: true }));
  if (mode === "update") await (i as ButtonInteraction).deferUpdate();
  else await i.deferReply({ flags: MessageFlags.Ephemeral });
  return i.editReply(sceneEdit(await pending) as MessageEditOptions);
}

/**
 * Something that was to become a public reply (a battle board, a listening panel) failed after
 * the public deferReply: remove the "thinking…" reply and tell only the person who asked.
 */
export async function failPrivately(i: Replyable, text: string) {
  await i.deleteReply().catch(() => {});
  await i.followUp(note("wrong", text, { ephemeral: true }));
}
