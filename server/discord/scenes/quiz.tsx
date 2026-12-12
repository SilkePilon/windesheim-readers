/** The solo quiz result and the flashcards (front, back, done). */
import { svgUri } from "../../og/cards";
import { drawable } from "../../og/render";
import { copy, type Loc } from "../i18n";
import { Icon, IconTile, Line, Pill, Pills, Slab, Stage, StatTile, TONES, Text, type PillSpec } from "./parts";
import { renderScene, sentences } from "./render";
import { FONT_HEAD, LABEL, LOOKS, P, TEXT, W, fitText, textWidth } from "./theme";
import type { Scene } from "./types";

const PAD_X = 48;
const INNER = W - 2 * PAD_X;

/** The site's score tones: mint from 80 %, orange from 50 %, else pink. */
const toneOf = (ratio: number) => (ratio >= 0.8 ? P.mint : ratio >= 0.5 ? "#FFA41B" : P.pink);

function ringUri(ratio: number, size: number, stroke: number) {
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const arc =
    ratio > 0
      ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${toneOf(ratio)}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${len * Math.min(1, ratio)} ${len}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`
      : "";
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="${stroke}"/>${arc}</svg>`,
  );
}

export interface QuizResultData {
  lesson: string;
  score: number;
  total: number;
  /** XP earned; null for guests. */
  xp: number | null;
  /** Per question: right or wrong. */
  dots: boolean[];
}

const RING = 300;
const DOT_GAP = 10;

/** "4 / 5" in a score ring; beside it the title, the lesson, an XP chip and a dot per question. */
export function quizResultScene(d: QuizResultData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const look = LOOKS.stage;
  const ratio = d.total > 0 ? d.score / d.total : 0;
  const perfect = d.total > 0 && d.score >= d.total;
  const title = perfect ? c.perfect : c.quizDone;
  const score = `${d.score} / ${d.total}`;
  // Inside the ring's hole (~220 px across).
  const scoreSize = Math.min(96, Math.floor(220 / textWidth(score, "head", 1)));
  const colW = INNER - RING - 50;
  const lesson = fitText(drawable(d.lesson), { family: "head", width: colW, max: 48, min: TEXT, lines: 2 });
  // The dots are decoration (the score is in the ring): one row, or two when there are many.
  const dots = d.dots.slice(0, 40);
  const perRow = dots.length > 16 ? Math.ceil(dots.length / 2) : dots.length;
  const dot = Math.min(48, Math.floor((colW - (perRow - 1) * DOT_GAP) / Math.max(1, perRow)));
  const dotRows = perRow ? Math.ceil(dots.length / perRow) : 0;
  const colH = 72 + 16 + Math.ceil(lesson.lines * lesson.size * 1.15) + (d.xp !== null ? 16 + 64 + 5 : 0) + (dotRows ? 24 + dotRows * (dot + 5) + (dotRows - 1) * DOT_GAP : 0);
  const height = 44 + Math.max(RING, colH) + 48;
  return renderScene(
    <Stage look={look} height={height} pad={`44px ${PAD_X}px 48px`}>
      <div style={{ display: "flex", alignItems: "center", gap: 50, flexGrow: 1 }}>
        <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center", width: RING, height: RING, flexShrink: 0 }}>
          <img src={ringUri(ratio, RING, 28)} width={RING} height={RING} style={{ position: "absolute", left: 0, top: 0 }} />
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <span style={{ fontFamily: FONT_HEAD, fontWeight: 700, fontSize: scoreSize, lineHeight: 1 }}>{score}</span>
            <span style={{ marginTop: 6, fontWeight: 900, fontSize: LABEL, color: look.sub }}>{c.rightLabel}</span>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16, flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <IconTile name={perfect ? "trophy" : "target"} tone={perfect ? TONES.gold : TONES.primary} size={72} />
            <Line text={title} size={64} family="head" color={look.fg} />
          </div>
          <Text text={d.lesson} size={lesson.size} lines={lesson.lines} color={look.sub} />
          {d.xp !== null ? (
            <div style={{ display: "flex" }}>
              <Pill text={c.gain(d.xp)} tone={TONES.gold} icon="zap" size={36} />
            </div>
          ) : null}
          {dotRows ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: DOT_GAP, width: perRow * dot + (perRow - 1) * DOT_GAP, marginTop: 8 }}>
              {dots.map((ok, i) => (
                <Slab key={i} shade={ok ? P.mintShade : P.pinkShade} lip={5} radius={999} outer={{ width: dot, height: dot }} face={{ alignItems: "center", justifyContent: "center", background: ok ? P.mint : P.pink }}>
                  <Icon name={ok ? "check" : "x"} color={P.white} size={Math.round(dot * 0.6)} stroke={3.4} />
                </Slab>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </Stage>,
    { width: W, height },
    sentences(`${title} ${d.lesson}`, c.score(d.score, d.total), d.xp !== null && c.gain(d.xp)),
  );
}

export interface CardData {
  side: "front" | "back";
  chips: string[];
  front: string;
  back?: string;
  isNew?: boolean;
}

const CARD_H = 620;
const CARD_PAD = 44;

/** A white flashcard on lilac: the front large, or on the back the front small and the back large. */
export function cardScene(d: CardData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const look = LOOKS.lilac;
  const pills: PillSpec[] = [
    ...d.chips.map((text, i) => ({ text, tone: i === 0 ? TONES.primary : TONES.white })),
    ...(d.isNew ? [{ text: c.isNew, tone: TONES.gold, icon: "sparkles" as const }] : []),
  ];
  // The card fills the picture under the chips; the text gets what is left inside it.
  const cardH = CARD_H - 44 - (LABEL + 28) - 26 - 12 - 44;
  const textW = INNER - 2 * 56;
  const front = drawable(d.front);
  const back = drawable(d.back ?? "");
  const isBack = d.side === "back";
  const small = fitText(front, { family: "body", width: textW, max: 34, min: 34, lines: 2 });
  const smallH = isBack ? Math.ceil(small.lines * 34 * 1.12) + 2 * 20 + 4 : 0;
  const main = fitText(isBack ? back : front, { family: "head", width: textW, max: isBack ? 64 : 76, min: TEXT, lines: 6, height: cardH - 2 * CARD_PAD - smallH });
  return renderScene(
    <Stage look={look} height={CARD_H}>
      <Pills items={pills} budget={INNER} />
      <Slab
        shade={P.chunky}
        lip={12}
        radius={40}
        outer={{ height: cardH, marginTop: 26 }}
        face={{ flexDirection: "column", alignItems: "center", justifyContent: "center", boxSizing: "border-box", padding: `${CARD_PAD}px 56px`, background: P.white, color: P.ink }}
      >
        {isBack ? (
          <>
            <Text text={front} size={34} lines={small.lines} family="body" weight={800} color={P.muted} align="center" />
            <div style={{ display: "flex", width: 160, height: 4, margin: "20px 0", borderRadius: 999, background: P.lilac2 }} />
          </>
        ) : null}
        <Text text={isBack ? back : front} size={main.size} lines={main.lines} align="center" />
      </Slab>
    </Stage>,
    { width: W, height: CARD_H },
    sentences(`${c.flashcard}: ${d.chips.join(", ")}`, d.isNew && c.isNew, `${c.front}: ${d.front}`, isBack && d.back !== undefined && `${c.back}: ${d.back}`),
  );
}

export interface CardsDoneData {
  title: string;
  reviewed: number;
  /** XP earned; null for guests and mistake rounds. */
  xp: number | null;
}

/** The end of a flashcard round: how many cards and the XP. */
export function cardsDoneScene(d: CardsDoneData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const look = LOOKS.lilac;
  const height = 450;
  const title = fitText(drawable(d.title), { family: "head", width: INNER - 132 - 36, max: 64, min: TEXT, lines: 2 });
  return renderScene(
    <Stage look={look} height={height}>
      <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
        <IconTile name="check" tone={TONES.mint} size={132} />
        <Text text={d.title} size={title.size} lines={title.lines} weight={700} color={P.ink} />
      </div>
      <div style={{ display: "flex", gap: 24, marginTop: "auto", marginBottom: 8 }}>
        <StatTile icon="layers" tone={TONES.primary} value={c.num(d.reviewed)} short={c.short(d.reviewed)} label={c.reviewed(d.reviewed)} width={420} />
        {d.xp !== null ? <StatTile icon="zap" tone={TONES.gold} value={`+${c.num(d.xp)}`} short={`+${c.short(d.xp)}`} label={c.xpEarned} width={420} /> : null}
      </div>
    </Stage>,
    { width: W, height },
    sentences(d.title, `${d.reviewed} ${c.reviewed(d.reviewed)}`, d.xp !== null && c.gain(d.xp)),
  );
}
