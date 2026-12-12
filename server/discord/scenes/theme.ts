// Palette, looks, legibility floors and text fitting for the bot's pictures. The colours are
// the site's (src/index.css, the same `P` as the link-preview cards); the answer shapes keep
// the battle stage's colours (src/pages/battle/stage.tsx).
import { FONT_BODY, FONT_HEAD, P } from "../../og/cards";
import type { ShapeName } from "../shapes";
import type { SceneTheme } from "./types";

export { FONT_BODY, FONT_HEAD, P };

/** Every scene is 1200 px wide; a phone shows it ~340 px wide. */
export const W = 1200;
/** Floors at 1200 px: anything needed to play or understand, and secondary labels (chips). */
export const TEXT = 40;
export const LABEL = 30;

/** Dark text on gold, like the site's gold answer block. */
export const GOLD_INK = "#5A3B00";
export const INK = P.ink;

export interface TileStyle {
  bg: string;
  shade: string;
  fg: string;
}

export const SHAPE_STYLE: Record<ShapeName, TileStyle> = {
  triangle: { bg: P.pink, shade: P.pinkShade, fg: P.white },
  diamond: { bg: P.blue, shade: P.blueShade, fg: P.white },
  circle: { bg: P.gold, shade: P.goldShade, fg: GOLD_INK },
  square: { bg: P.mint, shade: P.mintShade, fg: P.white },
  hexagon: { bg: P.orange, shade: P.orangeShade, fg: P.white },
  star: { bg: "#9B7BFF", shade: "#7650E6", fg: P.white },
};

/** A picture's backdrop and the colours that read on it. */
export interface Look {
  bg: string;
  fg: string;
  /** Secondary text. */
  sub: string;
  /** Translucent chips. */
  glass: string;
  /** Confetti shapes (two strengths). */
  confetti: [string, string];
  /** A wrong answer at the reveal: flattened (no lip) and translucent; its words stay at least 70% opaque. */
  dim: { bg: string; fg: string };
  /** The first chip (or the title chip). */
  accent: TileStyle;
  /** Ring around avatars, the colour of the backdrop. */
  ring: string;
  /** Sun rays in the corner (the gold themes). */
  sun?: boolean;
}

const stage: Look = {
  bg: `linear-gradient(160deg, ${P.grape} 0%, #2A1C6B 100%)`,
  fg: P.white,
  sub: "rgba(255,255,255,0.78)",
  glass: "rgba(255,255,255,0.14)",
  confetti: ["rgba(255,255,255,0.07)", "rgba(255,255,255,0.045)"],
  dim: { bg: "rgba(255,255,255,0.08)", fg: "rgba(255,255,255,0.7)" },
  accent: { bg: P.primary, shade: P.primaryShade, fg: P.white },
  ring: "#2A2160",
};

const sun: Look = {
  bg: "linear-gradient(160deg, #FFF6DA 0%, #FFE7A8 100%)",
  fg: INK,
  sub: "rgba(36,26,74,0.72)",
  glass: "rgba(255,255,255,0.72)",
  confetti: ["rgba(255,200,61,0.30)", "rgba(255,138,31,0.14)"],
  dim: { bg: "rgba(255,255,255,0.5)", fg: "rgba(36,26,74,0.7)" },
  accent: { bg: P.orange, shade: P.orangeShade, fg: P.white },
  ring: "#FFF0C4",
  sun: true,
};

export const LOOKS = {
  stage,
  sun,
  purple: {
    ...stage,
    bg: `linear-gradient(135deg, ${P.primary} 0%, ${P.primaryShade} 62%, #35199A 100%)`,
    sub: "rgba(255,255,255,0.85)",
    glass: "rgba(255,255,255,0.16)",
    accent: { bg: P.blue, shade: P.blueShade, fg: P.white },
    ring: "#4F27D0",
  },
  lilac: {
    ...stage,
    bg: `linear-gradient(160deg, ${P.lilac} 0%, ${P.lilac2} 100%)`,
    fg: INK,
    sub: P.muted,
    glass: P.white,
    confetti: ["rgba(107,60,246,0.07)", "rgba(107,60,246,0.045)"],
    ring: P.white,
  },
} satisfies Record<string, Look>;

/** `battle` and `quiz` use the site's battle stage; `checkpoint` and `daily` the gold sun. */
export const lookFor = (theme: SceneTheme): Look => (theme === "checkpoint" || theme === "daily" ? LOOKS.sun : LOOKS.stage);

// ---------------------------------------------------------------- text fitting

export type Family = "head" | "body";

// Advance widths of ASCII 32–126 in hundredths of an em, measured from the brand fonts with
// satori: Fredoka (the wider of 600/700) and Nunito 900 (our widest body weight).
// prettier-ignore
const ADVANCE: Record<Family, number[]> = {
  head: [24,25,40,73,45,79,70,19,36,36,48,51,22,41,22,50,57,38,58,57,55,50,53,53,55,53,23,22,58,45,58,48,84,69,62,62,67,61,62,72,66,24,54,60,57,81,68,73,60,76,61,55,65,69,59,95,69,64,60,33,50,33,50,78,45,56,56,50,57,54,37,55,56,25,25,51,30,80,57,56,55,55,43,46,37,57,58,75,54,58,55,36,21,36,56],
  body: [29,27,52,60,60,96,77,27,41,41,46,60,27,45,27,30,60,60,60,60,60,60,60,60,60,60,27,27,60,60,60,50,95,76,70,67,79,61,58,75,79,31,37,71,59,88,76,81,68,81,71,65,66,75,74,113,70,65,63,40,35,40,60,50,40,57,62,47,62,56,37,63,61,28,29,58,35,90,61,60,62,62,43,50,38,60,59,91,57,58,49,44,32,44,60],
};

/** Width of one character in em: accented letters count as their base letter. */
function advance(ch: string, family: Family): number {
  const code = ch.charCodeAt(0);
  if (code >= 32 && code <= 126) return ADVANCE[family][code - 32]! / 100;
  const base = ch.normalize("NFD").charCodeAt(0);
  if (base >= 32 && base <= 126) return ADVANCE[family][base - 32]! / 100;
  return 0.65;
}

/** Estimated width of `s` in px (no kerning; slightly generous). */
export function textWidth(s: string, family: Family, size: number): number {
  let em = 0;
  for (const ch of s) em += advance(ch, family);
  return em * size;
}

/** Lines `s` takes in a box `width` px wide, wrapping at spaces like satori (long words break). */
export function lineCount(s: string, family: Family, size: number, width: number): number {
  const words = s.split(" ").filter(Boolean);
  if (!words.length) return 0;
  const space = advance(" ", family) * size;
  let lines = 1;
  let used = 0;
  for (const word of words) {
    let w = textWidth(word, family, size);
    if (used > 0 && used + space + w <= width) {
      used += space + w;
      continue;
    }
    if (used > 0) lines++;
    // A word wider than the box breaks over several lines.
    while (w > width) {
      lines++;
      w -= width;
    }
    used = w;
  }
  return lines;
}

/**
 * The longest cut at which `wants`, each cut to it, fit in `room` together: the ones within an
 * even share stay whole and the longer ones share what is left. Infinity when all fit as they are.
 */
export function fairCap(wants: number[], room: number): number {
  const sorted = [...wants].sort((a, b) => a - b);
  let rest = room;
  for (let i = 0; i < sorted.length; i++) {
    const share = rest / (sorted.length - i);
    if (sorted[i]! > share) return Math.floor(share);
    rest -= sorted[i]!;
  }
  return Infinity;
}

/**
 * The largest size from `max` down to `min` (in steps of 2) at which `s` fits in `lines`
 * lines (and in `height` px, if given); at `min` it is clamped with an ellipsis. Returns the
 * size and the lines it takes, so the caller can size the box and set `lineClamp`.
 */
export function fitText(
  s: string,
  o: { family: Family; width: number; max: number; min: number; lines: number; height?: number },
): { size: number; lines: number } {
  const lh = o.family === "head" ? 1.15 : 1.12;
  const room = (size: number) => Math.max(1, Math.min(o.lines, o.height ? Math.floor(o.height / (size * lh)) : o.lines));
  for (let size = o.max; size > o.min; size -= 2) {
    const n = lineCount(s, o.family, size, o.width);
    if (n <= room(size)) return { size, lines: Math.max(1, n) };
  }
  return { size: o.min, lines: Math.max(1, Math.min(room(o.min), lineCount(s, o.family, o.min, o.width))) };
}
