// Components V2 building blocks in the site's look: brand colours as container accents,
// chunky buttons, Kahoot-style answer colours (the battle stage uses pink/blue/gold/mint).
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  escapeMarkdown,
  type AttachmentBuilder,
  type MessageActionRowComponentBuilder,
} from "discord.js";
import { env } from "../env";

export const COLOR = {
  primary: 0x6b3cf6,
  gold: 0xffc83d,
  mint: 0x19c59b,
  pink: 0xff5c8a,
  blue: 0x3e8bff,
  orange: 0xff8a1f,
  grape: 0x1b1536,
  muted: 0x7a6fa8,
} as const;

/** Answer tiles: colour + letter, like the battle stage. */
export const ANSWER_MARK = ["🟥", "🟦", "🟨", "🟩", "🟧", "🟪"];
export const LETTERS = ["A", "B", "C", "D", "E", "F"];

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

export const card = (accent: number = COLOR.primary) => new ContainerBuilder().setAccentColor(accent);
export const text = (s: string) => new TextDisplayBuilder().setContent(clip(s, 3900));
export const sep = (large = false, divider = true) =>
  new SeparatorBuilder().setDivider(divider).setSpacing(large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);

export function button(id: string, label: string, style: ButtonStyle = ButtonStyle.Secondary, opts: { emoji?: string; disabled?: boolean } = {}) {
  const b = new ButtonBuilder().setCustomId(id).setLabel(clip(label, 80)).setStyle(style);
  if (opts.emoji) b.setEmoji(opts.emoji);
  if (opts.disabled) b.setDisabled(true);
  return b;
}

export function linkButton(url: string, label: string, emoji?: string) {
  const b = new ButtonBuilder().setURL(url).setLabel(clip(label, 80)).setStyle(ButtonStyle.Link);
  if (emoji) b.setEmoji(emoji);
  return b;
}

export const row = (...items: MessageActionRowComponentBuilder[]) => new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(items);

/** Text with a button on the right. */
export const section = (s: string, accessory: ButtonBuilder) => new SectionBuilder().addTextDisplayComponents(text(s)).setButtonAccessory(accessory);

/** Text with a small image on the right. */
export const thumbSection = (s: string, url: string) => new SectionBuilder().addTextDisplayComponents(text(s)).setThumbnailAccessory(new ThumbnailBuilder().setURL(url));

export const gallery = (...urls: string[]) => new MediaGalleryBuilder().addItems(urls.map((u) => new MediaGalleryItemBuilder().setURL(u)));

/** ▰▰▰▱▱ progress, `width` cells. */
export function bar(value: number, total: number, width = 10) {
  const filled = total > 0 ? Math.round((value / total) * width) : 0;
  return "▰".repeat(Math.max(0, Math.min(width, filled))) + "▱".repeat(Math.max(0, width - filled));
}

/** Discord timestamp markup: relative ("in 12 seconds") updates live in every client. */
export const relTime = (ms: number) => `<t:${Math.round(ms / 1000)}:R>`;

export const siteUrl = (path: string) => `${env.appUrl.replace(/\/$/, "")}${path}`;

/** The brand logo as a public image (for thumbnails). */
export const LOGO_URL = () => siteUrl("/brand/icon-192.png");

/** A Components V2 message body. */
export function v2(containers: (ContainerBuilder | ActionRowBuilder<MessageActionRowComponentBuilder> | TextDisplayBuilder)[], opts: { ephemeral?: boolean; files?: AttachmentBuilder[] } = {}) {
  return {
    components: containers,
    flags: (V2 | (opts.ephemeral ? EPHEMERAL : 0)) as number,
    files: opts.files ?? [],
    allowedMentions: { parse: [] as never[] },
  };
}

/** Same body for `message.edit`/`interaction.update` (no ephemeral flag allowed there). */
export function v2edit(containers: Parameters<typeof v2>[0], files?: AttachmentBuilder[]) {
  return { components: containers, flags: V2 as number, allowedMentions: { parse: [] as never[] }, ...(files ? { files, attachments: [] } : {}) };
}

export { ButtonStyle };
