/**
 * Renders the README banner in a light and a dark version (committed), with the same satori
 * pipeline and brand pieces as the link-preview cards.
 *
 *   bun scripts/readme-header.tsx    # writes .github/media/header-{light,dark}.png
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderPng } from "../server/og/render";
import { FONT_BODY, FONT_HEAD, Logo, P, svgUri } from "../server/og/cards";

const W = 1600;
const H = 480;

/** Faint shapes from the logo, scattered over the banner. */
function Shapes({ dark }: { dark: boolean }) {
  const a = dark ? "rgba(255,255,255,0.07)" : "#E4DBFF";
  const b = dark ? "rgba(255,255,255,0.045)" : "#EAE3FF";
  const tri = (x: number, y: number, s: number, c: string) =>
    `<path d="M${x} ${y - s} L${x + s * 1.1} ${y + s * 0.8} L${x - s * 1.1} ${y + s * 0.8} Z" fill="${c}" stroke="${c}" stroke-width="${s * 0.3}" stroke-linejoin="round"/>`;
  const dia = (x: number, y: number, s: number, c: string) =>
    `<path d="M${x} ${y - s} L${x + s} ${y} L${x} ${y + s} L${x - s} ${y} Z" fill="${c}" stroke="${c}" stroke-width="${s * 0.25}" stroke-linejoin="round"/>`;
  const sq = (x: number, y: number, s: number, r: number, c: string) =>
    `<rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" rx="${s * 0.24}" fill="${c}" transform="rotate(${r} ${x} ${y})"/>`;
  const dot = (x: number, y: number, r: number, c: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
  const shapes =
    dot(40, 30, 90, a) + tri(150, 450, 70, b) + dia(420, 70, 28, b) + sq(1250, 430, 80, -14, a) + dot(1560, 120, 70, b) + dia(1530, 400, 30, a) + tri(1060, 60, 30, b);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${shapes}</svg>`;
  return <img src={svgUri(svg)} width={W} height={H} style={{ position: "absolute", left: 0, top: 0 }} />;
}

function Banner({ dark }: { dark: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        width: W,
        height: H,
        position: "relative",
        borderRadius: 40,
        overflow: "hidden",
        background: dark ? P.grape : P.lilac,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT_BODY,
      }}
    >
      <Shapes dark={dark} />
      <div style={{ display: "flex", alignItems: "center", gap: 44 }}>
        <Logo size={176} />
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 112, letterSpacing: -3, lineHeight: 1 }}>
            <span style={{ color: dark ? P.white : P.ink }}>Windesheim</span>
            <span style={{ color: dark ? "#A88BFF" : P.primary, marginLeft: 26 }}>Readers</span>
          </div>
          <div style={{ display: "flex", marginTop: 18, fontSize: 38, fontWeight: 800, color: dark ? "#B3A8D9" : P.muted }}>
            Turn a course reader into lessons, flashcards and quiz battles
          </div>
        </div>
      </div>
    </div>
  );
}

const out = join(import.meta.dir, "..", ".github", "media");
mkdirSync(out, { recursive: true });
for (const dark of [false, true]) {
  const file = join(out, `header-${dark ? "dark" : "light"}.png`);
  writeFileSync(file, await renderPng(<Banner dark={dark} />, { width: W, height: H }));
  console.log("wrote", file);
}
