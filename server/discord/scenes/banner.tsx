/**
 * The bot's profile banner (design A): "Battle. / Luister. / Oefen." with the pink, blue and
 * mint answer tiles. Drawn in 680×240 units and scaled, so it works at 680×240, 1360×480 and
 * 1200×424 (the /help picture). Discord covers the bottom-left with the avatar and the
 * top-right with the "…" button (BANNER_COVERS): nothing but background goes there.
 */
import { svgUri } from "../../og/cards";
import { copy, type Loc } from "../i18n";
import type { ShapeName } from "../shapes";
import { Shape, Slab } from "./parts";
import { renderScene } from "./render";
import { FONT_BODY, FONT_HEAD, P, SHAPE_STYLE, textWidth } from "./theme";
import type { Scene } from "./types";

const BW = 680;
const BH = 240;

/** What Discord draws over the banner, in 680×240 units: the avatar (bottom-left) and the "…" button (top-right). */
export const BANNER_COVERS = [
  { x: 128, y: 230, r: 104 },
  { x: 617, y: 54, r: 36 },
];

/** The words: three rows of a tile and a word, in 680×240 units. */
const WORDS = { x: 268, y: 24, tile: 50, gap: 16, rowGap: 12, font: 52 };
/** The gold tile, tilted, bottom-right. */
const GOLD = { x: 596, y: 152, size: 58, tilt: -10 };

const lipOf = (size: number) => Math.round(size * 0.09);

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where the words and the gold tile land, in 680×240 units (lips and tilt included, text widths generous). */
export function bannerBoxes(loc: Loc): { words: Box; gold: Box } {
  const row = Math.max(WORDS.tile + lipOf(WORDS.tile), WORDS.font);
  const text = Math.max(...copy(loc).scenes.banner.map((w) => textWidth(w, "head", WORDS.font)));
  // A square turned by `tilt` spans side × (|cos| + |sin|) around its centre; the lip adds at most its depth.
  const t = (GOLD.tilt * Math.PI) / 180;
  const half = (GOLD.size * (Math.abs(Math.cos(t)) + Math.abs(Math.sin(t)))) / 2 + lipOf(GOLD.size);
  const cx = GOLD.x + GOLD.size / 2;
  const cy = GOLD.y + GOLD.size / 2;
  return {
    words: { left: WORDS.x, top: WORDS.y, right: WORDS.x + WORDS.tile + WORDS.gap + text, bottom: WORDS.y + 3 * row + 2 * WORDS.rowGap },
    gold: { left: cx - half, top: cy - half, right: cx + half, bottom: cy + half },
  };
}

// Soft shapes, mostly where the avatar and the button sit anyway, never behind the words.
const DECO = svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${BW}" height="${BH}" viewBox="0 0 ${BW} ${BH}">
  <circle cx="34" cy="22" r="64" fill="rgba(255,255,255,0.08)"/>
  <path d="M205 22 l13 13 l-13 13 l-13 -13z" fill="rgba(255,255,255,0.12)"/>
  <rect x="604" y="168" width="96" height="96" rx="22" fill="rgba(255,255,255,0.07)" transform="rotate(16 652 216)"/>
  <path d="M244 226 l14 -22 l14 22z" fill="rgba(255,255,255,0.07)"/>
  <circle cx="640" cy="40" r="46" fill="rgba(0,0,0,0.10)"/>
</svg>`);

function Tile({ shape, size }: { shape: ShapeName; size: number }) {
  const s = SHAPE_STYLE[shape];
  return (
    <Slab shade={s.shade} lip={lipOf(size)} radius={size * 0.28} outer={{ width: size, height: size, flexShrink: 0 }} face={{ alignItems: "center", justifyContent: "center", background: s.bg }}>
      <Shape name={shape} color={s.fg} size={size * 0.5} />
    </Slab>
  );
}

const ROWS: ShapeName[] = ["triangle", "diamond", "square"];

/** Banner design A at any size with the 680×240 shape; also the /help picture. */
export function bannerScene(size: { width: number; height: number }, loc: Loc): Promise<Scene> {
  const words = copy(loc).scenes.banner;
  const s = Math.min(size.width / BW, size.height / BH);
  const x = (u: number) => Math.round(u * (size.width / BW));
  const y = (u: number) => Math.round(u * (size.height / BH));
  return renderScene(
    <div
      style={{
        position: "relative",
        display: "flex",
        width: size.width,
        height: size.height,
        background: `linear-gradient(135deg, #8257FF 0%, ${P.primary} 38%, ${P.primaryShade} 100%)`,
        fontFamily: FONT_BODY,
        color: P.white,
      }}
    >
      <img src={DECO} width={size.width} height={size.height} style={{ position: "absolute", left: 0, top: 0 }} />
      <div style={{ position: "absolute", left: x(WORDS.x), top: y(WORDS.y), display: "flex", flexDirection: "column", gap: Math.round(WORDS.rowGap * s) }}>
        {ROWS.map((shape, i) => (
          <div key={shape} style={{ display: "flex", alignItems: "center", gap: Math.round(WORDS.gap * s) }}>
            <Tile shape={shape} size={Math.round(WORDS.tile * s)} />
            <div style={{ display: "flex", fontFamily: FONT_HEAD, fontWeight: 700, fontSize: Math.round(WORDS.font * s), lineHeight: 1, letterSpacing: -0.5 * s }}>{words[i]}</div>
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", left: x(GOLD.x), top: y(GOLD.y), display: "flex", transform: `rotate(${GOLD.tilt}deg)` }}>
        <Tile shape="circle" size={Math.round(GOLD.size * s)} />
      </div>
    </div>,
    size,
    `Windesheim Readers: ${words.join(" ")}`,
  );
}
