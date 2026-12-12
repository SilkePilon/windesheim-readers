/**
 * Shared parts of the bot's pictures, in the site's Speelveld look: chunky tiles with a darker
 * bottom lip, Fredoka/Nunito, confetti shapes. Satori: flexbox only, and every div with more
 * than one child needs `display: flex`. All user and content text goes through drawable().
 */
import { createElement, type CSSProperties, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Award,
  BookOpen,
  Brain,
  CalendarDays,
  Check,
  Crown,
  Flame,
  GripVertical,
  Headphones,
  Layers,
  Link,
  Pause,
  Pencil,
  Sparkles,
  Sun,
  Swords,
  Target,
  Trophy,
  Users,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { svgUri } from "../../og/cards";
import { drawable } from "../../og/render";
import type { ShapeName } from "../shapes";
import type { Person } from "./types";
import { FONT_BODY, FONT_HEAD, GOLD_INK, LABEL, P, SHAPE_STYLE, TEXT, W, textWidth, type Look, type TileStyle } from "./theme";

// ---------------------------------------------------------------- backdrop

/** An absolutely placed piece of confetti. */
const bit = (left: number, top: number, size: number, extra: CSSProperties): CSSProperties => ({ position: "absolute", left, top, width: size, height: size, ...extra });

/**
 * The faint logo shapes scattered over the backdrop (and the sun's rays for the gold looks).
 * Plain boxes rather than one picture-sized image: resvg draws those far faster.
 */
function Confetti({ width: w, height: h, look }: { width: number; height: number; look: Look }) {
  const [a, b] = look.confetti;
  const tri = { w: h * 0.14, h: h * 0.1 };
  const diamond = h * 0.035 * Math.SQRT2;
  const sun = { x: w - 70, y: 70 };
  return (
    <div style={{ position: "absolute", left: 0, top: 0, display: "flex", width: w, height: h }}>
      <div style={bit(w * 0.03 - h * 0.09, h * 0.06 - h * 0.09, h * 0.18, { borderRadius: 999, background: a })} />
      <img
        src={svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${tri.w}" height="${tri.h}" viewBox="0 0 ${tri.w} ${tri.h}"><path d="M0 ${tri.h} L${tri.w / 2} 0 L${tri.w} ${tri.h}Z" fill="${b}"/></svg>`)}
        width={tri.w}
        height={tri.h}
        style={{ position: "absolute", left: w * 0.1, top: h * 0.85 }}
      />
      <div style={bit(w * 0.55 - diamond / 2, h * 0.085 - diamond / 2, diamond, { background: a, transform: "rotate(45deg)" })} />
      <div style={bit(w * 0.97 - h * 0.08, h * 0.93 - h * 0.08, h * 0.16, { borderRadius: 999, background: b })} />
      {look.sun ? (
        <>
          <div style={bit(sun.x - 120, sun.y - 120, 240, { borderRadius: 999, background: a })} />
          {Array.from({ length: 12 }, (_, i) => {
            const t = (i * Math.PI) / 6;
            return <div key={i} style={{ position: "absolute", left: sun.x + 175 * Math.cos(t) - 36, top: sun.y + 175 * Math.sin(t) - 11, width: 72, height: 22, borderRadius: 11, background: a, transform: `rotate(${i * 30}deg)` }} />;
          })}
        </>
      ) : (
        <div style={bit(w * 0.9, h * 0.04, h * 0.14, { borderRadius: h * 0.03, background: a, transform: "rotate(14deg)" })} />
      )}
    </div>
  );
}

/** A picture's frame: backdrop, confetti and padding (kept inside the size by border-box). */
export function Stage({ look, height, width = W, pad = "44px 48px", children }: { look: Look; height: number; width?: number; pad?: string; children: ReactNode }) {
  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        width,
        height,
        boxSizing: "border-box",
        padding: pad,
        background: look.bg,
        fontFamily: FONT_BODY,
        color: look.fg,
      }}
    >
      <Confetti width={width} height={height} look={look} />
      {/* Satori paints absolute boxes after their in-flow siblings; a relative layer keeps the
          content above the confetti. */}
      <div style={{ position: "relative", display: "flex", flexDirection: "column", flexGrow: 1, minHeight: 0 }}>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------- text

/**
 * Room for glyphs that hang outside their line box (Fredoka's "j" hook, descenders), which
 * `overflow: hidden` would cut: padding, taken back with negative margins so the layout is
 * unchanged. Satori boxes are content-box, so a given width or maxWidth stays the text's.
 */
function bleed(size: number, style: CSSProperties = {}): CSSProperties {
  const x = Math.ceil(size * 0.14);
  const y = Math.ceil(size * 0.08);
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  return {
    padding: `${y}px ${x}px`,
    marginTop: num(style.marginTop) - y,
    marginBottom: num(style.marginBottom) - y,
    marginLeft: num(style.marginLeft) - x,
    marginRight: num(style.marginRight) - x,
  };
}

/** A text block clamped to `lines` with an ellipsis; long words break. */
export function Text({
  text,
  size,
  lines,
  family = "head",
  weight = family === "head" ? 600 : 900,
  color,
  lineHeight = family === "head" ? 1.15 : 1.12,
  align,
}: {
  text: string;
  size: number;
  lines: number;
  family?: "head" | "body";
  weight?: number;
  color?: string;
  lineHeight?: number;
  align?: "left" | "center" | "right";
}) {
  return (
    <div
      style={{
        display: "block",
        fontFamily: family === "head" ? FONT_HEAD : FONT_BODY,
        fontWeight: weight,
        fontSize: size,
        lineHeight,
        color,
        // Satori clamps without `overflow: hidden` (which would cost a mask and cut overhanging glyphs).
        lineClamp: lines,
        wordBreak: "break-word",
        textAlign: align,
      }}
    >
      {drawable(text)}
    </div>
  );
}

/** One line that ends in an ellipsis when it doesn't fit (mid-word; this needs `overflow: hidden`). */
export function Line({ text, size, family = "body", weight = family === "head" ? 700 : 900, color, style }: { text: string; size: number; family?: "head" | "body"; weight?: number; color?: string; style?: CSSProperties }) {
  return (
    <div
      style={{
        display: "block",
        minWidth: 0,
        fontFamily: family === "head" ? FONT_HEAD : FONT_BODY,
        fontWeight: weight,
        fontSize: size,
        lineHeight: 1.15,
        color,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        ...style,
        ...bleed(size, style),
      }}
    >
      {drawable(text)}
    </div>
  );
}

// ---------------------------------------------------------------- lips

/**
 * A box with the site's darker bottom lip: a second box `lip` px lower, behind the face. A
 * box-shadow looks the same, but resvg draws one through a filter and a mask, which made the
 * pictures several times slower. `outer` places the pair in its parent, `face` styles the box
 * (it must be opaque: the lip box is behind all of it).
 */
export function Slab({ shade, lip, radius, outer, face, children }: { shade: string; lip: number; radius: number; outer?: CSSProperties; face?: CSSProperties; children?: ReactNode }) {
  return (
    <div style={{ position: "relative", display: "flex", ...outer }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: lip, bottom: -lip, borderRadius: radius, background: shade }} />
      <div style={{ position: "relative", display: "flex", flexGrow: 1, minWidth: 0, borderRadius: radius, ...face }}>{children}</div>
    </div>
  );
}

/** A bar or block with its lip inside the bottom edge (the site's inset style). */
export function Inset({ bg, shade, lip, radius, style, children }: { bg: string; shade: string; lip: number; radius: number | string; style?: CSSProperties; children?: ReactNode }) {
  return (
    <div style={{ position: "relative", display: "flex", borderRadius: radius, background: shade, ...style }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: lip, borderRadius: radius, background: bg }} />
      {children == null ? null : <div style={{ position: "relative", display: "flex" }}>{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- icons and shapes

const ICONS = {
  award: Award,
  book: BookOpen,
  brain: Brain,
  calendar: CalendarDays,
  check: Check,
  crown: Crown,
  flame: Flame,
  grip: GripVertical,
  headphones: Headphones,
  layers: Layers,
  link: Link,
  pause: Pause,
  pencil: Pencil,
  sparkles: Sparkles,
  sun: Sun,
  swords: Swords,
  target: Target,
  trophy: Trophy,
  users: Users,
  x: X,
  zap: Zap,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;

const iconCache = new Map<string, string>();
/** A Lucide icon (ISC) as an image. */
export function Icon({ name, color, size, stroke = 2.6 }: { name: IconName; color: string; size: number; stroke?: number }) {
  const key = `${name}|${color}|${stroke}`;
  let src = iconCache.get(key);
  if (!src) {
    src = svgUri(renderToStaticMarkup(createElement(ICONS[name], { size: 24, color, strokeWidth: stroke })));
    iconCache.set(key, src);
  }
  return <img src={src} width={size} height={size} style={{ width: size, height: size, flexShrink: 0 }} />;
}

const SHAPE_PATH: Record<ShapeName, string> = {
  triangle: `<path d="M12 3.5 22 20.5H2Z"/>`,
  diamond: `<path d="M12 2 22 12 12 22 2 12Z"/>`,
  circle: `<circle cx="12" cy="12" r="10"/>`,
  square: `<rect x="2.5" y="2.5" width="19" height="19" rx="3"/>`,
  hexagon: `<path d="M12 1.5 21.1 6.75V17.25L12 22.5 2.9 17.25V6.75Z"/>`,
  star: `<path d="M12 2.1 14.7 8.88 22 9.36 16.37 14.02 18.17 21.09 12 17.2 5.83 21.09 7.63 14.02 2 9.36 9.3 8.88Z"/>`,
};

/** An answer shape (the site's battle stage glyphs, plus hexagon and star). */
export function Shape({ name, color, size }: { name: ShapeName; color: string; size: number }) {
  const src = svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round">${SHAPE_PATH[name]}</g></svg>`,
  );
  return <img src={src} width={size} height={size} style={{ width: size, height: size, flexShrink: 0 }} />;
}

/** A white disc with a check (correct) or a cross (your wrong pick); `solid` (on white) fills it. */
export function Mark({ ok, size, solid }: { ok: boolean; size: number; solid?: boolean }) {
  const tone = ok ? P.mint : P.pink;
  const shade = ok ? P.mintShade : P.pinkShade;
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: size, height: size, borderRadius: 999, background: solid ? tone : P.white, flexShrink: 0 }}>
      <Icon name={ok ? "check" : "x"} color={solid ? P.white : shade} size={Math.round(size * 0.66)} stroke={3.6} />
    </div>
  );
}

/** A rounded square in a site colour with a darker lip and a glyph, like the icon set. */
export function IconTile({ name, tone, size }: { name: IconName; tone: TileStyle; size: number }) {
  return (
    <Slab
      shade={tone.shade}
      lip={Math.round(size * 0.08)}
      radius={Math.round(size * 0.3)}
      outer={{ width: size, height: size, flexShrink: 0 }}
      face={{ alignItems: "center", justifyContent: "center", background: tone.bg }}
    >
      <Icon name={name} color={tone.fg} size={Math.round(size * 0.58)} />
    </Slab>
  );
}

export const TONES = {
  primary: { bg: P.primary, shade: P.primaryShade, fg: P.white },
  mint: { bg: P.mint, shade: P.mintShade, fg: P.white },
  pink: { bg: P.pink, shade: P.pinkShade, fg: P.white },
  blue: { bg: P.blue, shade: P.blueShade, fg: P.white },
  gold: { bg: P.gold, shade: P.goldShade, fg: GOLD_INK },
  orange: { bg: P.orange, shade: P.orangeShade, fg: P.white },
  white: { bg: P.white, shade: P.chunky, fg: P.ink },
} satisfies Record<string, TileStyle>;

// ---------------------------------------------------------------- pills

/** Horizontal padding and icon room of a pill at `size`. */
const pillChrome = (size: number, icon: boolean) => Math.round(size * 1.3) + (icon ? size + 14 : 0);

/** The width a pill wants, estimated. */
export const pillWidth = (text: string, size = LABEL, icon = false) => pillChrome(size, icon) + textWidth(drawable(text), "body", size);

/** A chunky chip (no lip when `tone.shade` is empty). `maxWidth` ends the text in an ellipsis. */
export function Pill({ text, tone, icon, size = LABEL, maxWidth }: { text: string; tone: TileStyle; icon?: IconName; size?: number; maxWidth?: number }) {
  const outer: CSSProperties = { flexShrink: 1, minWidth: 0, maxWidth };
  const face: CSSProperties = {
    alignItems: "center",
    gap: 12,
    height: size + 28,
    boxSizing: "border-box",
    padding: `0 ${Math.round(size * 0.65)}px 0 ${Math.round(icon ? size * 0.5 : size * 0.65)}px`,
    background: tone.bg,
    color: tone.fg,
    fontFamily: FONT_BODY,
    fontWeight: 900,
    fontSize: size,
    lineHeight: 1,
  };
  const body = (
    <>
      {icon ? <Icon name={icon} color={tone.fg} size={size + 2} /> : null}
      {/* The ellipsis needs overflow hidden, which costs a mask: only when the pill may be cut. */}
      <div style={{ display: "block", minWidth: 0, whiteSpace: "nowrap", ...(maxWidth ? { overflow: "hidden", textOverflow: "ellipsis" } : {}) }}>{drawable(text)}</div>
    </>
  );
  if (!tone.shade) return <div style={{ display: "flex", borderRadius: 999, ...outer, ...face }}>{body}</div>;
  return (
    <Slab shade={tone.shade} lip={5} radius={999} outer={outer} face={face}>
      {body}
    </Slab>
  );
}

/**
 * Widths for a row of pills within `budget`. Pills drop off the end until the rest fit with
 * the long ones cut to `min`; then the long ones share one width (ending in an ellipsis), so
 * short pills stay whole. Returns one width per pill that stays.
 */
export function fitRow(wants: number[], budget: number, gap: number, min = 170): number[] {
  const sum = (ws: number[]) => ws.reduce((a, b) => a + b, 0) + gap * Math.max(0, ws.length - 1);
  const w = [...wants];
  while (w.length && sum(w.map((x) => Math.min(x, min))) > budget) w.pop();
  if (sum(w) <= budget) return w;
  const sorted = [...w].sort((a, b) => a - b);
  let rest = budget - gap * (w.length - 1);
  let cap = min;
  for (let i = 0; i < sorted.length; i++) {
    const share = rest / (sorted.length - i);
    if (sorted[i]! > share) {
      cap = Math.floor(share);
      break;
    }
    rest -= sorted[i]!;
  }
  return w.map((x) => Math.min(x, cap));
}

export interface PillSpec {
  text: string;
  tone: TileStyle;
  icon?: IconName;
}

/** A row of pills that never runs out of `budget` px. */
export function Pills({ items, budget, size = LABEL, gap = 14 }: { items: PillSpec[]; budget: number; size?: number; gap?: number }) {
  const wants = items.map((p) => Math.ceil(pillWidth(p.text, size, !!p.icon)));
  const fits = fitRow(wants, budget, gap);
  return (
    <div style={{ display: "flex", alignItems: "center", gap, maxWidth: budget, minWidth: 0 }}>
      {fits.map((w, i) => (
        <Pill key={i} {...items[i]!} size={size} maxWidth={w < wants[i]! ? w : undefined} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- people

/** The site's avatar colours (src/components/game/player-avatar.tsx): stable per name. */
const AVATAR_TONES: [string, string][] = [
  [P.blue, P.white],
  [P.orange, P.white],
  [P.pink, P.white],
  [P.mint, P.white],
  [P.primary, P.white],
  [P.gold, P.ink],
];
function toneFor(name: string): [string, string] {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length]!;
}

/** A name we can draw, or "?" (a name of only emoji or CJK). */
export const nameOf = (p: Person) => drawable(p.name) || "?";

const PNG_URI = "data:image/png;base64,";
/**
 * The avatar if it is a well-formed PNG data URI, else null. Satori throws on a broken image
 * and that would cost the whole picture, so anything else falls back to the initial.
 */
function safePng(uri: string | null): string | null {
  if (!uri?.startsWith(PNG_URI)) return null;
  const b64 = uri.slice(PNG_URI.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const head = Buffer.from(b64.slice(0, 44), "base64");
  const ok = head.length >= 24 && head.readUInt32BE(0) === 0x89504e47 && head.toString("latin1", 12, 16) === "IHDR" && head.readUInt32BE(16) > 0 && head.readUInt32BE(20) > 0;
  return ok ? uri : null;
}

/** A round avatar with a ring, or a coloured initial when there is no picture. */
export function Avatar({ person, size, ring }: { person: Person; size: number; ring: string }) {
  const border = `${Math.max(3, Math.round(size / 16))}px solid ${ring}`;
  const src = safePng(person.avatar);
  if (src) return <img src={src} width={size} height={size} style={{ width: size, height: size, boxSizing: "border-box", borderRadius: 999, border, flexShrink: 0 }} />;
  const [bg, fg] = toneFor(person.name);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        boxSizing: "border-box",
        flexShrink: 0,
        borderRadius: 999,
        background: bg,
        border,
        color: fg,
        fontFamily: FONT_HEAD,
        fontWeight: 700,
        fontSize: Math.round(size * 0.42),
        lineHeight: 1,
      }}
    >
      {nameOf(person)[0]!.toUpperCase()}
    </div>
  );
}

/** A "+N" disc for the people that didn't fit. */
export function More({ n, size, ring, tone = TONES.white }: { n: number; size: number; ring: string; tone?: TileStyle }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: size,
        height: size,
        boxSizing: "border-box",
        padding: `0 ${Math.round(size * 0.18)}px`,
        flexShrink: 0,
        borderRadius: 999,
        background: tone.bg,
        border: `${Math.max(3, Math.round(size / 16))}px solid ${ring}`,
        color: tone.fg,
        fontFamily: FONT_BODY,
        fontWeight: 900,
        fontSize: Math.round(size * 0.4),
        lineHeight: 1,
      }}
    >
      +{n}
    </div>
  );
}

/** Overlapping avatars in at most `max` slots: the last becomes "+N" when there are more. */
export function AvatarStack({ people, max, size, ring }: { people: Person[]; max: number; size: number; ring: string }) {
  const shown = people.length > max ? people.slice(0, max - 1) : people;
  const extra = people.length - shown.length;
  const overlap = -Math.round(size * 0.3);
  return (
    <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
      {shown.map((p, i) => (
        <div key={i} style={{ display: "flex", marginLeft: i ? overlap : 0 }}>
          <Avatar person={p} size={size} ring={ring} />
        </div>
      ))}
      {extra > 0 ? (
        <div style={{ display: "flex", marginLeft: shown.length ? overlap : 0 }}>
          <More n={extra} size={size} ring={ring} />
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- tiles

export type TileState = "plain" | "correct" | "dim";

/** Room an answer tile needs around its label, for sizing. */
export const TILE = { padX: 24, padY: 16, border: 6, gap: 10, lip: 9 } as const;

/**
 * An answer block like the site's battle stage: the shape on top, the label below. At the
 * reveal a wrong tile is flattened (`dim`), the right one gets a white ring; `top` holds the
 * avatars, counts and marks on the right of the shape.
 */
export function AnswerTile({
  shape,
  label,
  width,
  height,
  font,
  lines,
  look,
  state = "plain",
  top,
  shapeSize = 44,
}: {
  shape: ShapeName;
  label: string;
  width: number;
  height: number;
  font: number;
  lines: number;
  look: Look;
  state?: TileState;
  top?: ReactNode;
  shapeSize?: number;
}) {
  const s = SHAPE_STYLE[shape];
  const dim = state === "dim";
  const face: CSSProperties = {
    flexDirection: "column",
    justifyContent: "space-between",
    boxSizing: "border-box",
    padding: `${TILE.padY}px ${TILE.padX}px`,
    border: `${TILE.border}px solid ${state === "correct" ? P.white : "transparent"}`,
    background: dim ? look.dim.bg : s.bg,
    color: dim ? look.dim.fg : s.fg,
  };
  const body = (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: Math.max(shapeSize, 48), gap: 10 }}>
        <Shape name={shape} color={dim ? s.bg : s.fg} size={shapeSize} />
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>{top}</div>
      </div>
      <Text text={label} size={font} lines={lines} family="body" />
    </>
  );
  // A wrong tile at the reveal is flattened: translucent, without its lip.
  if (dim) return <div style={{ display: "flex", width, height, flexShrink: 0, borderRadius: 28, ...face }}>{body}</div>;
  return (
    <Slab shade={s.shade} lip={TILE.lip} radius={28} outer={{ width, height, flexShrink: 0 }} face={face}>
      {body}
    </Slab>
  );
}

/** Room for the value in a stat tile `width` px wide: padding, the icon tile and the gap. */
const statRoom = (width: number) => width - 2 * 22 - 56 - 14;

/** The value for a stat tile: `full` if it fits at the 40 px floor, else `short` ("1,2 mln."). */
export const fitValue = (full: string, short: string, width: number) => (textWidth(full, "head", TEXT) <= statRoom(width) ? full : short);

/** A white stat card: a coloured icon tile, the value large, its label under it. */
export function StatTile({ icon, tone, value, short = value, label, width, valueSize = 48 }: { icon: IconName; tone: TileStyle; value: string; short?: string; label: string; width: number; valueSize?: number }) {
  const shown = fitValue(value, short, width);
  const size = Math.max(TEXT, Math.min(valueSize, Math.floor(statRoom(width) / Math.max(1, textWidth(shown, "head", 1)))));
  return (
    <Slab shade={P.chunky} lip={8} radius={28} outer={{ width }} face={{ flexDirection: "column", gap: 10, boxSizing: "border-box", padding: "18px 22px", background: P.white, color: P.ink }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <IconTile name={icon} tone={tone} size={56} />
        <Line text={shown} size={size} family="head" color={P.ink} />
      </div>
      <Line text={label} size={LABEL} weight={800} color={P.muted} />
    </Slab>
  );
}

/** A segmented progress bar: finished parts filled, the current part marked. */
export function Segments({ total, current, height = 22, done }: { total: number; current: number; height?: number; done?: boolean }) {
  const n = Math.max(1, Math.min(total, 200));
  const gap = n <= 12 ? 10 : n <= 30 ? 6 : 3;
  return (
    <div style={{ display: "flex", gap, width: "100%" }}>
      {Array.from({ length: n }, (_, i) => {
        const filled = done || i < current - 1;
        const now = !done && i === current - 1;
        const style = { flex: 1, height };
        if (filled) return <Inset key={i} bg={P.gold} shade={P.goldShade} lip={5} radius={999} style={style} />;
        if (now) return <Inset key={i} bg={P.white} shade={P.chunky} lip={5} radius={999} style={style} />;
        return <div key={i} style={{ display: "flex", ...style, borderRadius: 999, background: "rgba(255,255,255,0.22)" }} />;
      })}
    </div>
  );
}
