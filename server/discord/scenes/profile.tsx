/** A student's profile and the weekly leaderboard, on the site's purple. */
import { svgUri } from "../../og/cards";
import { drawable } from "../../og/render";
import { copy, type Loc } from "../i18n";
import { Avatar, Icon, IconTile, Inset, Line, Pill, Pills, Stage, StatTile, TONES, nameOf, pillWidth } from "./parts";
import { renderScene, sentences } from "./render";
import { FONT_HEAD, GOLD_INK, LOOKS, P, TEXT, W, fitText } from "./theme";
import type { Person, Scene } from "./types";

const look = LOOKS.purple;
const PAD_X = 48;
const INNER = W - 2 * PAD_X;
const glass = { bg: look.glass, shade: "", fg: look.fg };

function levelRing(progress: number, size: number, stroke: number) {
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const arc =
    progress > 0
      ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${P.gold}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${len * progress} ${len}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`
      : "";
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="${stroke}"/>${arc}</svg>`,
  );
}

export interface ProfileData {
  person: Person;
  level: number;
  levelName: string;
  /** Progress to the next level, 0–1. */
  progress: number;
  weekRank: number | null;
  xp: number;
  streak: number;
  weekXp: number;
  badges: number;
}

/** The avatar in a gold level ring, name, level bar and four stat tiles. */
export function profileScene(d: ProfileData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const height = 580;
  const progress = Number.isFinite(d.progress) ? Math.max(0, Math.min(1, d.progress)) : 0;
  const colW = INNER - 236 - 40;
  const name = nameOf(d.person);
  const rank = d.weekRank !== null ? c.weekRank(d.weekRank) : null;
  const rankW = rank ? Math.ceil(pillWidth(rank, 32, true)) + 18 : 0;
  const nameSize = fitText(name, { family: "head", width: colW - rankW, max: 72, min: 44, lines: 1 }).size;
  const tileW = Math.floor((INNER - 3 * 18) / 4);
  const alt = sentences(
    `${d.person.name}: ${c.level(d.level)} · ${d.levelName}`,
    d.weekRank !== null && c.weekRank(d.weekRank),
    `${c.num(d.xp)} ${c.statXp}, ${d.streak} ${c.statStreak}, ${c.num(d.weekXp)} ${c.statWeek}, ${d.badges} ${c.statBadges}`,
  );
  return renderScene(
    <Stage look={look} height={height}>
      <div style={{ display: "flex", alignItems: "center", gap: 40, flexShrink: 0 }}>
        <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center", width: 236, height: 236, flexShrink: 0 }}>
          <img src={levelRing(progress, 236, 16)} width={236} height={236} style={{ position: "absolute", left: 0, top: 0 }} />
          <Avatar person={d.person} size={184} ring={look.ring} />
          <div
            style={{
              position: "absolute",
              right: 0,
              bottom: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              minWidth: 86,
              height: 86,
              boxSizing: "border-box",
              padding: "0 12px",
              borderRadius: 999,
              background: P.gold,
              border: `6px solid ${look.ring}`,
              color: GOLD_INK,
              fontFamily: FONT_HEAD,
              fontWeight: 700,
              fontSize: d.level >= 100 ? 34 : 44,
              lineHeight: 1,
            }}
          >
            {d.level}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", width: colW, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <Line text={name} size={nameSize} family="head" color={look.fg} style={{ flexShrink: 1 }} />
            {rank ? (
              <div style={{ display: "flex", flexShrink: 0 }}>
                <Pill text={rank} tone={TONES.blue} icon="trophy" size={32} />
              </div>
            ) : null}
          </div>
          <Line text={`${c.level(d.level)} · ${drawable(d.levelName)}`} size={TEXT} color={look.sub} style={{ marginTop: 12 }} />
          <div style={{ display: "flex", width: "100%", height: 28, marginTop: 20, borderRadius: 999, background: "rgba(255,255,255,0.2)" }}>
            <Inset bg={P.gold} shade={P.goldShade} lip={6} radius={999} style={{ width: `${Math.max(4, Math.round(progress * 100))}%`, height: 28 }} />
          </div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 18, marginTop: "auto", marginBottom: 8 }}>
        <StatTile icon="zap" tone={TONES.gold} value={c.num(d.xp)} short={c.short(d.xp)} label={c.statXp} width={tileW} />
        <StatTile icon="flame" tone={TONES.orange} value={c.num(d.streak)} short={c.short(d.streak)} label={c.statStreak} width={tileW} />
        <StatTile icon="sparkles" tone={TONES.mint} value={c.num(d.weekXp)} short={c.short(d.weekXp)} label={c.statWeek} width={tileW} />
        <StatTile icon="award" tone={TONES.pink} value={c.num(d.badges)} short={c.short(d.badges)} label={c.statBadges} width={tileW} />
      </div>
    </Stage>,
    { width: W, height },
    alt,
  );
}

const STEPS = [
  { at: 1, block: 84, avatar: 96, bg: "#A9B6CF", shade: "#8592AD" },
  { at: 0, block: 104, avatar: 112, bg: P.gold, shade: P.goldShade },
  { at: 2, block: 68, avatar: 96, bg: "#E59B62", shade: "#C07A45" },
];
/** The 1st place column: avatar, name, XP and its block. */
const PODIUM_H = 112 + 8 + 50 + 46 + 10 + 104;
const ROW_H = 80;
const ROW_GAP = 12;

interface Row {
  rank: number;
  person: Person;
  xp: number;
}

/** Ranks 4–10: rank, avatar, name and XP on a glass row. */
function ListRow({ row, width, xp }: { row: Row; width: number; xp: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        width,
        height: ROW_H,
        boxSizing: "border-box",
        padding: "0 22px 0 14px",
        borderRadius: 24,
        background: "rgba(255,255,255,0.14)",
      }}
    >
      <Line text={`${row.rank}`} size={TEXT} family="head" color={look.sub} style={{ width: 62, flexShrink: 0, textAlign: "center" }} />
      <Avatar person={row.person} size={56} ring={look.ring} />
      <Line text={nameOf(row.person)} size={TEXT} color={look.fg} style={{ flex: 1 }} />
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
        <Icon name="zap" color={P.gold} size={32} />
        <Line text={xp} size={TEXT} family="head" color={look.fg} />
      </div>
    </div>
  );
}

export interface LeaderboardData {
  /** The week's dates, e.g. "8 – 14 dec". */
  range: string;
  /** In rank order; students who opted out are already left out. */
  rows: Row[];
}

/** The week's top 3 on a podium, ranks 4–10 in two columns under it. */
export function leaderboardScene(d: LeaderboardData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const top = d.rows.slice(0, 3);
  const rest = d.rows.slice(3, 10);
  const listRows = Math.ceil(rest.length / 2);
  const listH = listRows ? listRows * ROW_H + (listRows - 1) * ROW_GAP + 28 : 0;
  const height = d.rows.length ? 40 + 64 + 24 + PODIUM_H + listH + 48 : 420;
  const colW = (INNER - 22) / 2;
  const columns = [rest.slice(0, listRows), rest.slice(listRows)];
  const alt = sentences(`${c.leaderboard} ${d.range}`, d.rows.length ? d.rows.map((r) => `${r.rank}. ${r.person.name}, ${c.xpOf(r.xp)}`).join("; ") : c.boardEmpty);
  return renderScene(
    <Stage look={look} height={height} pad={`40px ${PAD_X}px 48px`}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, flexShrink: 0, height: 64 }}>
        <IconTile name="trophy" tone={TONES.gold} size={64} />
        <Line text={c.leaderboard} size={52} family="head" color={look.fg} style={{ flex: 1 }} />
        <Pills items={[{ text: d.range, tone: glass, icon: "calendar" }]} budget={420} />
      </div>
      {d.rows.length ? null : (
        <div style={{ display: "flex", justifyContent: "center", marginTop: "auto", marginBottom: "auto" }}>
          <Line text={c.boardEmpty} size={TEXT} color={look.sub} />
        </div>
      )}
      {top.length ? (
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 22, height: PODIUM_H, marginTop: 24, flexShrink: 0 }}>
          {STEPS.map((s) => {
            const r = top[s.at];
            return (
              <div key={s.at} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 340 }}>
                {r ? (
                  <>
                    <Avatar person={r.person} size={s.avatar} ring={s.bg} />
                    <Line text={nameOf(r.person)} size={TEXT} family="head" color={look.fg} style={{ marginTop: 8, maxWidth: 330 }} />
                    <Line text={c.xpOf(r.xp)} size={TEXT} color={look.sub} style={{ marginBottom: 10, maxWidth: 330 }} />
                  </>
                ) : null}
                <Inset
                  bg={s.bg}
                  shade={s.shade}
                  lip={10}
                  radius={22}
                  style={{ justifyContent: "center", width: 270, height: s.block, boxSizing: "border-box", paddingTop: 8, color: P.ink, fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 48, lineHeight: 1, opacity: r ? 1 : 0.35 }}
                >
                  {r ? r.rank : s.at + 1}
                </Inset>
              </div>
            );
          })}
        </div>
      ) : null}
      {listRows ? (
        <div style={{ display: "flex", gap: 22, marginTop: 28 }}>
          {columns.map((col, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", gap: ROW_GAP, width: colW }}>
              {col.map((r) => (
                <ListRow key={r.rank + r.person.id} row={r} width={colW} xp={c.num(r.xp)} />
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </Stage>,
    { width: W, height },
    alt,
  );
}
