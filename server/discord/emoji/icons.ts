// Our own icon set, drawn from SVG and rendered to 128x128 PNGs for Discord's application
// emojis. Tiles (`wr_<name>`) are chunky coloured squares for message text; glyphs
// (`wb_<name>`) are transparent white marks for buttons and select options, readable on
// both grey and blurple buttons. Coloured shapes exist in both families.
import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Resvg } from "@resvg/resvg-js";
import * as L from "lucide-react";
import type { ShapeName } from "../shapes";
import { SHAPE_ORDER } from "../shapes";

export type TileName = "correct" | "wrong" | "xp" | "streak" | "timer" | "trophy" | "crown" | "sparkles" | "listen" | "battle" | "cards" | "lesson" | "brain" | "daily" | "players" | "join" | "target" | "again" | "game" | "link";
export type GlyphName = "play" | "pause" | "next" | "prev" | "stop" | "join" | "trophy" | "game" | "settings" | "brain" | "swords" | "chart" | "review" | "flip";

// Site palette (src/index.css, server/og/cards.tsx).
const C = {
  primary: ["#6B3CF6", "#4A22C4"],
  mint: ["#19C59B", "#0E9474"],
  pink: ["#FF5C8A", "#D63A68"],
  blue: ["#3E8BFF", "#2066D6"],
  gold: ["#FFC83D", "#E0A100"],
  orange: ["#FF8A1F", "#D46A0A"],
  lilac: ["#B49BFF", "#8E70F0"],
} as const;
const DARK_GOLD = "#5a3b00";

const svgPng = (svg: string, size = 128) => new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
const inner = (icon: L.LucideIcon) => renderToStaticMarkup(createElement(icon, { size: 24 })).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
const stroke = (icon: L.LucideIcon, color = "#fff", w = 2.5) => `<g fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${inner(icon)}</g>`;
const fill = (body: string, color = "#fff") => `<g fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round">${body}</g>`;

function tile([color, shade]: readonly [string, string] | readonly string[], body: string, scale = 3.0) {
  const g = 24 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
<rect x="6" y="16" width="116" height="106" rx="30" fill="${shade}"/>
<rect x="6" y="6" width="116" height="106" rx="30" fill="${color}"/>
<g transform="translate(${64 - g / 2} ${59 - g / 2}) scale(${scale})">${body}</g></svg>`;
}
const glyph = (body: string, scale = 4.4) => `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><g transform="translate(${64 - 12 * scale} ${64 - 12 * scale}) scale(${scale})">${body}</g></svg>`;

const SHAPE_PATH: Record<ShapeName, string> = {
  triangle: `<path d="M12 3.5 22 20.5H2Z"/>`,
  diamond: `<path d="M12 2 22 12 12 22 2 12Z"/>`,
  circle: `<circle cx="12" cy="12" r="10"/>`,
  square: `<rect x="2.5" y="2.5" width="19" height="19" rx="3"/>`,
  hexagon: `<path d="M12 2 20.7 7v10L12 22 3.3 17V7Z"/>`,
  star: `<path d="m12 2.4 2.9 6.3 6.8.8-5 4.7 1.3 6.8-6-3.4-6 3.4 1.3-6.8-5-4.7 6.8-.8Z"/>`,
};
const SHAPE_COLOR: Record<ShapeName, readonly string[]> = { triangle: C.pink, diamond: C.blue, circle: C.gold, square: C.mint, hexagon: C.orange, star: C.lilac };
const SHAPE_SCALE: Record<ShapeName, number> = { triangle: 3.1, diamond: 3.1, circle: 2.9, square: 2.9, hexagon: 3.0, star: 3.1 };

const TRANSPORT = {
  play: `<path d="M8 5.6v12.8a1.1 1.1 0 0 0 1.66.94l10.4-6.4a1.1 1.1 0 0 0 0-1.88L9.66 4.66A1.1 1.1 0 0 0 8 5.6z"/>`,
  pause: `<rect x="5.5" y="4.5" width="4.6" height="15" rx="1.4"/><rect x="13.9" y="4.5" width="4.6" height="15" rx="1.4"/>`,
  stop: `<rect x="5.5" y="5.5" width="13" height="13" rx="2.6"/>`,
  next: `<path d="M4.5 6.1v11.8a1 1 0 0 0 1.56.83l8.5-5.9a1 1 0 0 0 0-1.66l-8.5-5.9A1 1 0 0 0 4.5 6.1z"/><rect x="16.4" y="5" width="3.2" height="14" rx="1.3"/>`,
  prev: `<path d="M19.5 6.1v11.8a1 1 0 0 1-1.56.83l-8.5-5.9a1 1 0 0 1 0-1.66l8.5-5.9a1 1 0 0 1 1.56.83z"/><rect x="4.4" y="5" width="3.2" height="14" rx="1.3"/>`,
};

const TILES: Record<TileName, string> = {
  correct: tile(C.mint, stroke(L.Check, "#fff", 3.4)),
  wrong: tile(C.pink, stroke(L.X, "#fff", 3.4)),
  xp: tile(C.gold, stroke(L.Zap, DARK_GOLD, 2.6)),
  streak: tile(C.orange, stroke(L.Flame, "#fff", 2.6)),
  timer: tile(C.blue, stroke(L.Timer, "#fff", 2.6)),
  trophy: tile(C.gold, stroke(L.Trophy, DARK_GOLD, 2.5)),
  crown: tile(C.gold, stroke(L.Crown, DARK_GOLD, 2.4)),
  sparkles: tile(C.gold, stroke(L.Sparkles, DARK_GOLD, 2.4)),
  listen: tile(C.primary, stroke(L.Headphones, "#fff", 2.6)),
  battle: tile(C.pink, stroke(L.Swords, "#fff", 2.4)),
  cards: tile(C.blue, stroke(L.Layers, "#fff", 2.5)),
  lesson: tile(C.mint, stroke(L.BookOpen, "#fff", 2.5)),
  brain: tile(C.primary, stroke(L.Brain, "#fff", 2.3)),
  daily: tile(C.orange, stroke(L.Sun, "#fff", 2.6)),
  players: tile(C.blue, stroke(L.Users, "#fff", 2.5)),
  join: tile(C.mint, stroke(L.UserPlus, "#fff", 2.6)),
  target: tile(C.pink, stroke(L.Target, "#fff", 2.5)),
  again: tile(C.primary, stroke(L.RotateCcw, "#fff", 2.8)),
  game: tile(C.primary, stroke(L.Gamepad2, "#fff", 2.4)),
  link: tile(C.primary, stroke(L.Link, "#fff", 2.8)),
};

const GLYPHS: Record<GlyphName, string> = {
  play: glyph(fill(TRANSPORT.play)),
  pause: glyph(fill(TRANSPORT.pause)),
  next: glyph(fill(TRANSPORT.next)),
  prev: glyph(fill(TRANSPORT.prev)),
  stop: glyph(fill(TRANSPORT.stop)),
  join: glyph(stroke(L.UserPlus, "#fff", 2.6)),
  trophy: glyph(stroke(L.Trophy, "#fff", 2.4)),
  game: glyph(stroke(L.Gamepad2, "#fff", 2.4)),
  settings: glyph(stroke(L.SlidersHorizontal, "#fff", 2.6)),
  brain: glyph(stroke(L.Brain, "#fff", 2.2)),
  swords: glyph(stroke(L.Swords, "#fff", 2.4)),
  chart: glyph(stroke(L.ChartNoAxesColumn, "#fff", 2.8)),
  review: glyph(stroke(L.ListChecks, "#fff", 2.6)),
  flip: glyph(stroke(L.RefreshCw, "#fff", 2.6)),
};

/** Unicode stand-ins until (or unless) the application emojis are uploaded. */
export const TILE_FALLBACK: Record<TileName, string> = {
  correct: "✅", wrong: "❌", xp: "✨", streak: "🔥", timer: "⏱️", trophy: "🏆", crown: "👑", sparkles: "✨", listen: "🎧", battle: "⚔️",
  cards: "🗂️", lesson: "📘", brain: "🧠", daily: "☀️", players: "👥", join: "➕", target: "🎯", again: "🔁", game: "🎮", link: "🔗",
};
export const GLYPH_FALLBACK: Record<GlyphName, string> = {
  play: "▶️", pause: "⏸️", next: "⏭️", prev: "⏮️", stop: "⏹️", join: "➕", trophy: "🏆", game: "🎮", settings: "⚙️", brain: "🧠", swords: "⚔️", chart: "📊", review: "📝", flip: "🔄",
};
export const SHAPE_FALLBACK: Record<ShapeName, string> = { triangle: "🔺", diamond: "🔷", circle: "🟡", square: "🟩", hexagon: "🟧", star: "⭐" };

/** Application emoji names. */
export const tileEmojiName = (n: TileName) => `wr_${n}`;
export const glyphEmojiName = (n: GlyphName) => `wb_${n}`;
export const shapeTileEmojiName = (s: ShapeName) => `wr_${s}`;
export const shapeGlyphEmojiName = (s: ShapeName) => `wb_${s}`;

/** Every icon as SVG, by emoji name. */
export function iconSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [n, svg] of Object.entries(TILES)) out[tileEmojiName(n as TileName)] = svg;
  for (const [n, svg] of Object.entries(GLYPHS)) out[glyphEmojiName(n as GlyphName)] = svg;
  for (const s of SHAPE_ORDER) {
    out[shapeTileEmojiName(s)] = tile(SHAPE_COLOR[s], fill(SHAPE_PATH[s], s === "circle" ? DARK_GOLD : "#fff"), SHAPE_SCALE[s]);
    out[shapeGlyphEmojiName(s)] = glyph(fill(SHAPE_PATH[s], SHAPE_COLOR[s][0]), s === "circle" || s === "square" ? 4.4 : 4.8);
  }
  return out;
}

/** Every icon as a 128x128 PNG, by emoji name. */
export function renderIcons(): Record<string, Buffer> {
  return Object.fromEntries(Object.entries(iconSvgs()).map(([name, svg]) => [name, Buffer.from(svgPng(svg))]));
}

export const iconHash = (png: Uint8Array) => createHash("sha1").update(png).digest("hex");

/** A sheet of the whole set on Discord's dark grey (for eyeballing). */
export function iconSheet(cols = 11, cell = 150) {
  const svgs = Object.values(iconSvgs());
  const rows = Math.ceil(svgs.length / cols);
  const body = svgs.map((s, i) => `<g transform="translate(${(i % cols) * cell + 11} ${Math.floor(i / cols) * cell + 10})">${s.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</g>`).join("");
  return Buffer.from(svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${cols * cell}" height="${rows * cell}" viewBox="0 0 ${cols * cell} ${rows * cell}"><rect width="100%" height="100%" fill="#313338"/>${body}</svg>`, cols * cell));
}
