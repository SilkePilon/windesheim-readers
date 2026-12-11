/**
 * Images the bot posts (podium, profile), in the site's Speelveld look: the same palette,
 * fonts, logo and chunky chips as the link-preview cards (server/og). Satori: flexbox only.
 */
import type { ReactNode } from "react";
import { AVATAR_COLORS, Chip, Confetti, FONT_BODY, FONT_HEAD, Icon, P, TopBar } from "../og/cards";
import { drawable, renderPng } from "../og/render";

const W = 1200;
const H = 630;

function Stage({ children, tint = "dark", flushBottom = false }: { children: ReactNode; tint?: "dark" | "purple"; flushBottom?: boolean }) {
  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        width: W,
        height: H,
        // Satori sizes like CSS (content-box): without this the padding pushes content off the card.
        boxSizing: "border-box",
        padding: flushBottom ? "44px 56px 0" : "44px 56px",
        background: tint === "dark" ? `linear-gradient(160deg, ${P.grape} 0%, #2A1C6B 100%)` : `linear-gradient(160deg, ${P.primary} 0%, ${P.primaryShade} 100%)`,
        fontFamily: FONT_BODY,
        color: P.white,
      }}
    >
      <Confetti tint="dark" />
      {children}
    </div>
  );
}

const initial = (name: string) => (drawable(name)[0] ?? "?").toUpperCase();

function Avatar({ name, i, size }: { name: string; i: number; size: number }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: 999,
        background: AVATAR_COLORS[i % AVATAR_COLORS.length],
        border: `6px solid ${P.white}`,
        color: P.ink,
        fontFamily: FONT_HEAD,
        fontWeight: 700,
        fontSize: size * 0.45,
      }}
    >
      {initial(name)}
    </div>
  );
}

export interface PodiumEntry {
  name: string;
  score: number;
}

const PODIUM = [
  { place: 2, height: 140, color: P.blue, shade: P.blueShade },
  { place: 1, height: 190, color: P.gold, shade: P.goldShade },
  { place: 3, height: 104, color: P.pink, shade: P.pinkShade },
];

export function PodiumCard({ top, title, players, labels }: { top: PodiumEntry[]; title: string; players: number; labels: { points: (n: number) => string; players: string } }) {
  return (
    <Stage flushBottom>
      <TopBar right={<Chip color={P.primary} shade={P.primaryShade} text={labels.players} icon="users" />} />
      <div style={{ display: "flex", marginTop: 14, fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 40, color: "rgba(255,255,255,0.85)" }}>{drawable(title).slice(0, 60)}</div>
      <div style={{ display: "flex", flex: 1, alignItems: "flex-end", justifyContent: "center", gap: 26 }}>
        {PODIUM.map((slot) => {
          const e = top[slot.place - 1];
          return (
            <div key={slot.place} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 300 }}>
              {e ? (
                <>
                  {slot.place === 1 ? <Icon name="crown" size={56} color={P.gold} stroke={2.6} /> : null}
                  <Avatar name={e.name} i={slot.place} size={slot.place === 1 ? 118 : 96} />
                  <div style={{ display: "flex", marginTop: 10, fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 34, maxWidth: 300, overflow: "hidden", whiteSpace: "nowrap" }}>
                    {drawable(e.name).slice(0, 16) || "?"}
                  </div>
                  <div style={{ display: "flex", fontWeight: 900, fontSize: 26, color: "rgba(255,255,255,0.75)", marginBottom: 12 }}>{labels.points(e.score)}</div>
                </>
              ) : null}
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "center",
                  width: 260,
                  height: slot.height,
                  borderRadius: "28px 28px 0 0",
                  background: slot.color,
                  boxShadow: `inset 0 -14px 0 ${slot.shade}`,
                  paddingTop: 16,
                  color: P.ink,
                  fontFamily: FONT_HEAD,
                  fontWeight: 700,
                  fontSize: 76,
                  opacity: e ? 1 : 0.35,
                }}
              >
                {slot.place}
              </div>
            </div>
          );
        })}
      </div>
    </Stage>
  );
}

export interface ProfileCardData {
  name: string;
  level: number;
  levelTitle: string;
  progress: number;
  xp: number;
  streak: number;
  badges: number;
  weekXp: number;
  rank: number | null;
}

function Stat({ label, value, color, shade }: { label: string; value: string; color: string; shade: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, background: P.white, borderRadius: 28, boxShadow: `0 10px 0 ${shade}`, padding: "20px 22px", color: P.ink }}>
      <div style={{ display: "flex", fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 52, lineHeight: 1.1, color }}>{value}</div>
      <div style={{ display: "flex", fontWeight: 800, fontSize: 23, color: P.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</div>
    </div>
  );
}

export function ProfileCard({ d, labels }: { d: ProfileCardData; labels: { level: string; xp: string; streak: string; badges: string; week: string; rank: string } }) {
  return (
    <Stage tint="purple">
      <TopBar />
      <div style={{ display: "flex", alignItems: "center", gap: 30, marginTop: 36 }}>
        <Avatar name={d.name} i={d.level} size={150} />
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <div style={{ display: "flex", fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 64, lineHeight: 1.05 }}>{drawable(d.name).slice(0, 22) || "?"}</div>
          <div style={{ display: "flex", fontWeight: 900, fontSize: 30, color: "rgba(255,255,255,0.85)", marginTop: 6 }}>
            {labels.level} · {drawable(d.levelTitle)}
          </div>
          <div style={{ display: "flex", width: "100%", height: 26, borderRadius: 999, background: "rgba(255,255,255,0.22)", marginTop: 16 }}>
            <div style={{ display: "flex", width: `${Math.max(4, Math.round(d.progress * 100))}%`, height: 26, borderRadius: 999, background: P.gold, boxShadow: `inset 0 -6px 0 ${P.goldShade}` }} />
          </div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 18, marginTop: "auto", marginBottom: 10 }}>
        <Stat label={labels.xp} value={d.xp.toLocaleString("nl-NL")} color={P.primary} shade={P.primaryShade} />
        <Stat label={labels.streak} value={String(d.streak)} color={P.orange} shade={P.orangeShade} />
        <Stat label={labels.week} value={d.weekXp.toLocaleString("nl-NL")} color={P.mintShade} shade={P.mintShade} />
        <Stat label={labels.badges} value={String(d.badges)} color={P.pinkShade} shade={P.pinkShade} />
        {d.rank ? <Stat label={labels.rank} value={`#${d.rank}`} color={P.blueShade} shade={P.blueShade} /> : null}
      </div>
    </Stage>
  );
}

export const renderCard = (node: ReactNode) => renderPng(node, { width: W, height: H });
