// Components V2 building blocks: picture messages (one media gallery, text blocks, action rows),
// buttons and one-line notes.
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  TextDisplayBuilder,
  escapeMarkdown,
  type Message,
  type MessageActionRowComponentBuilder,
  type MessageEditOptions,
} from "discord.js";
import { env } from "../env";
import { emo, type TileName } from "./emoji";
import type { Scene } from "./scenes/types";

export const V2 = MessageFlags.IsComponentsV2;
export const EPHEMERAL = MessageFlags.Ephemeral;

/** Custom ids: `wr:<feature>:<action>:<args…>`, max 100 chars. */
export const cid = (...parts: (string | number)[]) => {
  const id = ["wr", ...parts].join(":");
  if (id.length > 100) throw new Error(`custom id too long: ${id}`);
  return id;
};
export const parseCid = (id: string) => (id.startsWith("wr:") ? id.split(":").slice(1) : null);

export const md = (s: string) => escapeMarkdown(s);
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** Text as one quote line, clipped: a "> " quote ends at the first line break, so breaks become spaces. */
export const quoteBlock = (text: string, max = 500) => `> ${md(clip(text.replace(/\s+/g, " ").trim(), max))}`;

const text = (s: string) => new TextDisplayBuilder().setContent(clip(s, 3900));
/** A Unicode emoji or an `emo.btn()` result. */
export type EmojiLike = string | { id?: string; name: string };

export function button(id: string, label: string, style: ButtonStyle = ButtonStyle.Secondary, opts: { emoji?: EmojiLike; disabled?: boolean } = {}) {
  const b = new ButtonBuilder().setCustomId(id).setLabel(clip(label, 80)).setStyle(style);
  if (opts.emoji) b.setEmoji(opts.emoji);
  if (opts.disabled) b.setDisabled(true);
  return b;
}

export function linkButton(url: string, label: string, emoji?: EmojiLike) {
  const b = new ButtonBuilder().setURL(url).setLabel(clip(label, 80)).setStyle(ButtonStyle.Link);
  if (emoji) b.setEmoji(emoji);
  return b;
}

export const row = (...items: MessageActionRowComponentBuilder[]) => new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(items);

/** Discord timestamp markup: relative ("in 12 seconds") updates live in every client. */
export const relTime = (ms: number) => `<t:${Math.round(ms / 1000)}:R>`;

export const siteUrl = (path: string) => `${env.appUrl.replace(/\/$/, "")}${path}`;

// ---------------------------------------------------------------------------------------
// Picture messages: one media gallery (the scene), text blocks, then action rows.

export interface SceneMessage {
  scene: Scene | null;
  blocks?: string[];
  rows?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

type SceneBody = Omit<SceneMessage, "scene">;

const TEXT_CAP = 4000;

/** Drop empty blocks and clip from the last block backwards so the message text totals <= 4000. */
function fitBlocks(blocks: string[]): string[] {
  const out = blocks.filter(Boolean);
  let excess = out.reduce((n, b) => n + b.length, 0) - TEXT_CAP;
  for (let i = out.length - 1; i >= 0 && excess > 0; i--) {
    const room = out[i]!.length - excess;
    if (room < 1) {
      excess -= out[i]!.length;
      out.splice(i, 1);
    } else {
      out[i] = clip(out[i]!, room);
      excess = 0;
    }
  }
  return out;
}

function sceneComponents(scene: Scene | null, m: SceneBody) {
  const parts: (MediaGalleryBuilder | TextDisplayBuilder | ActionRowBuilder<MessageActionRowComponentBuilder>)[] = [];
  if (scene) parts.push(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${scene.name}`).setDescription(clip(scene.alt, 1024))));
  for (const b of fitBlocks(m.blocks ?? [])) parts.push(text(b));
  parts.push(...(m.rows ?? []));
  return parts;
}

const attach = (scene: Scene) => new AttachmentBuilder(scene.png, { name: scene.name, description: clip(scene.alt, 1024) });
const NO_MENTIONS = { parse: [] as never[] };

/** Payload for reply / send / followUp. */
export function sceneMessage(m: SceneMessage, opts: { ephemeral?: boolean } = {}) {
  return {
    components: sceneComponents(m.scene, m),
    flags: (V2 | (opts.ephemeral ? EPHEMERAL : 0)) as number,
    files: m.scene ? [attach(m.scene)] : [],
    allowedMentions: NO_MENTIONS,
  };
}

/** Payload for edit / update: replaces the picture (the old attachment is dropped). */
export function sceneEdit(m: SceneMessage) {
  return {
    components: sceneComponents(m.scene, m),
    flags: V2 as number,
    files: m.scene ? [attach(m.scene)] : [],
    attachments: [] as never[],
    allowedMentions: NO_MENTIONS,
  };
}

// Whether an edit that points at `attachment://<name>` keeps the file already on the message
// is not documented. We try it; if Discord rejects or drops it, we re-upload from then on.
let reupload = false;
/** Forget what editKeep learned (tests). */
export const resetEditKeep = () => {
  reupload = false;
};

const CDN_URL = /^https:\/\/(cdn|media)\.discordapp\.(com|net)\//;
function galleryResolved(msg: Message) {
  for (const c of msg.components ?? []) {
    const json = (typeof (c as { toJSON?: unknown }).toJSON === "function" ? (c as { toJSON(): unknown }).toJSON() : c) as { type?: number; items?: { media?: { attachment_id?: string; url?: string } }[] };
    if (json.type !== 12) continue;
    const media = json.items?.[0]?.media;
    return !!media && (!!media.attachment_id || CDN_URL.test(media.url ?? ""));
  }
  return false;
}

/**
 * Edit text and buttons while keeping the picture `last` that is already on the message.
 * `before` is the message as it is before this edit, when the caller has it: one that does not
 * carry the picture gets it uploaded, which says nothing about Discord (the flag stays as it is).
 */
export async function editKeep(
  edit: (payload: MessageEditOptions) => Promise<Message>,
  last: Scene,
  m: SceneBody,
  before?: { attachments: ReadonlyMap<string, { name: string }> },
): Promise<Message> {
  const again = () => edit(sceneEdit({ ...m, scene: last }) as MessageEditOptions);
  if (reupload) return again();
  if (before && ![...before.attachments.values()].some((a) => a.name === last.name)) return again();
  // The sticky flag is set only once the re-upload worked, so an unrelated 400 or outage
  // does not switch the cheap path off for the rest of the process.
  const fallBack = async (why: string) => {
    const done = await again();
    reupload = true;
    console.log(`[discord] ${why}; re-uploading the picture from now on`);
    return done;
  };
  let result: Message;
  try {
    result = await edit({ components: sceneComponents(last, m), flags: V2, allowedMentions: NO_MENTIONS } as MessageEditOptions);
  } catch (err) {
    if ((err as { status?: number })?.status !== 400) throw err;
    return fallBack("edits cannot reference the existing picture");
  }
  if (galleryResolved(result)) return result;
  return fallBack("an edit dropped the existing picture");
}

/** A plain one-line message led by an icon. */
export function note(icon: TileName, content: string, opts: { ephemeral?: boolean } = {}) {
  return {
    content: `${emo.txt(icon)} ${content}`,
    ...(opts.ephemeral ? { flags: EPHEMERAL as number } : {}),
    allowedMentions: NO_MENTIONS,
  };
}

let commandIds = new Map<string, string>();
/** Command name → id, so `cmd()` can write clickable mentions (set on every bot start). */
export const setCommandIds = (cmds: { id: string; name: string }[]) => {
  commandIds = new Map(cmds.map((c) => [c.name, c.id]));
};

/** `</battle:123>` once ids are known, else "`/battle`". Subcommands: cmd("battle start"). */
export function cmd(name: string): string {
  const id = commandIds.get(name.split(" ")[0]!);
  return id ? `</${name}:${id}>` : `\`/${name}\``;
}

/** A small grey line: "-# a · b"; empty parts are dropped, nothing left gives "". */
export function line(...parts: (string | null | undefined | false)[]): string {
  const kept = parts.filter((p): p is string => !!p);
  return kept.length ? `-# ${kept.join(" · ")}` : "";
}

export { ButtonStyle };
