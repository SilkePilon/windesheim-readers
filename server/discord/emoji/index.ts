// `emo`: icons for message text and buttons. Until the application emojis are synced (or
// when the sync failed) every helper answers with its Unicode fallback.
import type { ShapeName } from "../shapes";
import { GLYPH_FALLBACK, SHAPE_FALLBACK, TILE_FALLBACK, glyphEmojiName, shapeGlyphEmojiName, shapeTileEmojiName, tileEmojiName, type GlyphName, type TileName } from "./icons";

export type { GlyphName, TileName } from "./icons";

let ids: Record<string, string> = {};

/** Emoji name → id of the uploaded application emojis (set by the sync). */
export function setEmojiIds(next: Record<string, string>) {
  ids = { ...next };
}
export const emojiIds = () => ids;

const txt = (name: string, fallback: string) => (ids[name] ? `<:${name}:${ids[name]}>` : fallback);
const btn = (name: string, fallback: string): { id?: string; name: string } => (ids[name] ? { id: ids[name], name } : { name: fallback });

export const emo = {
  txt: (n: TileName) => txt(tileEmojiName(n), TILE_FALLBACK[n]),
  btn: (n: GlyphName) => btn(glyphEmojiName(n), GLYPH_FALLBACK[n]),
  shapeTxt: (s: ShapeName) => txt(shapeTileEmojiName(s), SHAPE_FALLBACK[s]),
  shapeBtn: (s: ShapeName) => btn(shapeGlyphEmojiName(s), SHAPE_FALLBACK[s]),
};
