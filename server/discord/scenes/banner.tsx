/**
 * The bot's profile banner (design A): "Battle. / Luister. / Oefen." with the pink, blue and
 * mint answer tiles. Drawn in 680×240 units and scaled, so it works at 680×240, 1360×480 and
 * 1200×424 (the /help picture). Discord covers the bottom-left with the avatar (centre
 * (128, 230), r ≈ 104) and the top-right with the "…" button (centre (617, 54), r ≈ 36):
 * nothing but background goes there.
 */
import { svgUri } from "../../og/cards";
import { copy, type Loc } from "../i18n";
import type { ShapeName } from "../shapes";
import { Shape, Slab } from "./parts";
import { renderScene } from "./render";
import { FONT_BODY, FONT_HEAD, P, SHAPE_STYLE } from "./theme";
import type { Scene } from "./types";

const BW = 680;
const BH = 240;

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
    <Slab shade={s.shade} lip={Math.round(size * 0.09)} radius={size * 0.28} outer={{ width: size, height: size, flexShrink: 0 }} face={{ alignItems: "center", justifyContent: "center", background: s.bg }}>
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
      <div style={{ position: "absolute", left: x(268), top: y(24), display: "flex", flexDirection: "column", gap: Math.round(12 * s) }}>
        {ROWS.map((shape, i) => (
          <div key={shape} style={{ display: "flex", alignItems: "center", gap: Math.round(16 * s) }}>
            <Tile shape={shape} size={Math.round(50 * s)} />
            <div style={{ display: "flex", fontFamily: FONT_HEAD, fontWeight: 700, fontSize: Math.round(52 * s), lineHeight: 1, letterSpacing: -0.5 * s }}>{words[i]}</div>
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", left: x(596), top: y(152), display: "flex", transform: "rotate(-10deg)" }}>
        <Tile shape="circle" size={Math.round(58 * s)} />
      </div>
    </div>,
    size,
    `Windesheim Readers: ${words.join(" ")}`,
  );
}
