/**
 * A question, its reveal and a typed-answer result: chips, the prompt and the answer tiles of
 * the site's battle stage. Used by battles, the solo quiz, listening checkpoints and the daily
 * question; the picture grows with the text (a 300-character prompt, six long options).
 */
import type { ReactNode } from "react";
import { drawable } from "../../og/render";
import { copy, type Loc } from "../i18n";
import { SHAPE_ORDER, type ShapeName } from "../shapes";
import { AnswerTile, AvatarStack, Icon, Line, Mark, Pill, Pills, Slab, Stage, TILE, TONES, Text, pillWidth, type IconName, type PillSpec, type TileState } from "./parts";
import { altWithList, renderScene, sentences } from "./render";
import { FONT_HEAD, LABEL, P, TEXT, W, fitText, lineCount, lookFor, type Look, type TileStyle } from "./theme";
import type { Person, Scene, SceneTheme } from "./types";

const PAD_X = 48;
const INNER = W - 2 * PAD_X;
const PAD_TOP = 44;
const PAD_BOTTOM = 48;
const HEADER_H = LABEL + 28;
const GAP = 22;
const COL_W = (INNER - GAP) / 2;
const MIN_H = 600;
/** A fill-in question has only the answer field under the prompt. */
const MIN_H_FILL = 460;
/** Prompt lines: a 300-character prompt fits whole at the 40 px floor. */
const PROMPT_LINES = 7;

const THEME_ICON: Record<SceneTheme, IconName> = { battle: "swords", quiz: "target", checkpoint: "headphones", daily: "sun" };

const glass = (look: Look): TileStyle => ({ bg: look.glass, shade: "", fg: look.fg });
const shapeAt = (shapes: ShapeName[] | undefined, i: number): ShapeName => shapes?.[i] ?? SHAPE_ORDER[i % SHAPE_ORDER.length]!;

/** The title chip (if any) and the chips, with `right` (a result pill) at the end. */
function Header({ look, theme, title, chips, right, rightWidth = 0 }: { look: Look; theme: SceneTheme; title?: string; chips: string[]; right?: ReactNode; rightWidth?: number }) {
  const items: PillSpec[] = [
    ...(title ? [{ text: title, tone: look.accent, icon: THEME_ICON[theme] }] : []),
    ...chips.map((text, i) => ({ text, tone: !title && i === 0 ? look.accent : glass(look) })),
  ];
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, height: HEADER_H, flexShrink: 0 }}>
      <Pills items={items} budget={INNER - (right ? rightWidth + 16 : 0)} />
      {right}
    </div>
  );
}

/** The prompt, as large as it fits in `lines` lines (never below the 40 px floor). */
function fitPrompt(prompt: string, lines: number, max = 56) {
  const f = fitText(prompt, { family: "head", width: INNER, max, min: TEXT, lines });
  return { ...f, height: Math.ceil(f.lines * f.size * 1.15) };
}

interface Grid {
  font: number;
  lines: number;
  shapeSize: number;
  tileH: number;
}

/** One label size and tile height for all tiles: 2 columns; true/false gets two tall blocks. */
function gridFor(labels: string[]): Grid {
  const tf = labels.length <= 2;
  const maxLines = tf ? 2 : labels.length <= 4 ? 3 : 2;
  const width = COL_W - 2 * (TILE.padX + TILE.border);
  const max = tf ? 60 : 46;
  const font = Math.min(...labels.map((l) => fitText(l, { family: "body", width, max, min: TEXT, lines: maxLines }).size), max);
  const lines = Math.max(1, ...labels.map((l) => Math.min(maxLines, lineCount(l, "body", font, width))));
  const shapeSize = tf ? 60 : 44;
  const tileH = 2 * (TILE.padY + TILE.border) + Math.max(shapeSize, 48) + TILE.gap + Math.ceil(lines * font * 1.12);
  return { font, lines, shapeSize, tileH: Math.max(tileH, tf ? 196 : 150) };
}

const gridHeight = (n: number, g: Grid) => Math.ceil(n / 2) * g.tileH + (Math.ceil(n / 2) - 1) * GAP;

/** Tiles two by two. */
function TileGrid({ children }: { children: ReactNode[] }) {
  const rows: ReactNode[][] = [];
  for (let i = 0; i < children.length; i += 2) rows.push(children.slice(i, i + 2));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP, marginTop: "auto", flexShrink: 0 }}>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", gap: GAP }}>
          {r}
        </div>
      ))}
    </div>
  );
}

/** A fill-in question: an empty answer field that points at the button. */
function FillField({ look, hint }: { look: Look; hint: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 22,
        height: 132,
        marginTop: "auto",
        flexShrink: 0,
        boxSizing: "border-box",
        padding: "0 32px",
        borderRadius: 28,
        border: `4px dashed ${look.sub}`,
        background: look.dim.bg,
      }}
    >
      <Slab shade={P.goldShade} lip={6} radius={22} outer={{ width: 72, height: 72, flexShrink: 0 }} face={{ alignItems: "center", justifyContent: "center", background: P.gold }}>
        <Icon name="pencil" color={P.ink} size={40} />
      </Slab>
      <Line text={hint} size={TEXT} color={look.fg} />
    </div>
  );
}

interface OrderLayout {
  cols: number;
  font: number;
  lines: number;
  rowH: number;
  shown: string[];
}

function orderLayout(items: string[]): OrderLayout {
  const shown = items.slice(0, 8);
  const cols = shown.length <= 4 ? 1 : 2;
  const width = (cols === 1 ? INNER : COL_W) - 2 * 22 - 36 - 16;
  const font = Math.min(44, ...shown.map((t) => fitText(t, { family: "body", width, max: 44, min: TEXT, lines: 2 }).size));
  const lines = Math.max(1, ...shown.map((t) => Math.min(2, lineCount(t, "body", font, width))));
  return { cols, font, lines, rowH: 2 * 14 + Math.ceil(lines * font * 1.12), shown };
}

const orderHeight = (o: OrderLayout) => LABEL + 16 + Math.ceil(o.shown.length / o.cols) * (o.rowH + 8) + (Math.ceil(o.shown.length / o.cols) - 1) * 14;

/** An ordering question: the shuffled items as cards. */
function OrderItems({ look, layout, hint }: { look: Look; layout: OrderLayout; hint: string }) {
  const rows: string[][] = [];
  for (let i = 0; i < layout.shown.length; i += layout.cols) rows.push(layout.shown.slice(i, i + layout.cols));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: "auto", flexShrink: 0 }}>
      <Line text={hint} size={LABEL} color={look.sub} />
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", gap: GAP }}>
          {r.map((t, j) => (
            <Slab
              key={j}
              shade={P.chunky}
              lip={8}
              radius={22}
              outer={{ width: layout.cols === 1 ? INNER : COL_W, height: layout.rowH }}
              face={{ alignItems: "center", gap: 16, boxSizing: "border-box", padding: "0 22px", background: P.white, color: P.ink }}
            >
              <Icon name="grip" color={P.muted} size={36} />
              <Text text={t} size={layout.font} lines={layout.lines} family="body" />
            </Slab>
          ))}
        </div>
      ))}
    </div>
  );
}

export interface QuestionData {
  theme: SceneTheme;
  /** A title chip in front of the chips, e.g. "Vraag van de dag". */
  title?: string;
  chips: string[];
  prompt: string;
  kind: "choice" | "fill" | "order";
  options?: string[];
  shapes?: ShapeName[];
  /** An ordering question's shuffled items. */
  items?: string[];
}

/** A question: chips, the prompt, and answer tiles (choice), an answer field (fill) or the items (order). */
export function questionScene(d: QuestionData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const look = lookFor(d.theme);
  const options = (d.options ?? []).map(drawable);
  const prompt = fitPrompt(drawable(d.prompt), PROMPT_LINES);
  let body: ReactNode = null;
  let bodyH = 0;
  if (d.kind === "choice" && options.length) {
    const g = gridFor(options);
    bodyH = gridHeight(options.length, g);
    body = (
      <TileGrid>
        {options.map((label, i) => (
          <AnswerTile key={i} shape={shapeAt(d.shapes, i)} label={label} width={COL_W} height={g.tileH} font={g.font} lines={g.lines} look={look} shapeSize={g.shapeSize} />
        ))}
      </TileGrid>
    );
  } else if (d.kind === "fill") {
    bodyH = 132;
    body = <FillField look={look} hint={c.fillHint} />;
  } else if (d.kind === "order" && d.items?.length) {
    const o = orderLayout(d.items.map(drawable));
    bodyH = orderHeight(o);
    body = <OrderItems look={look} layout={o} hint={c.orderHint} />;
  }
  const height = Math.max(d.kind === "fill" ? MIN_H_FILL : MIN_H, PAD_TOP + HEADER_H + 26 + prompt.height + 34 + bodyH + PAD_BOTTOM);
  const head = [d.title, d.chips.join(", "), d.prompt];
  const alt =
    d.kind === "choice" && d.options?.length
      ? altWithList(head, c.answers, d.options.map((o, i) => `${c.shapes[shapeAt(d.shapes, i)]}: ${o}`))
      : d.kind === "order" && d.items?.length
        ? altWithList(head, c.orderHint, d.items)
        : sentences(...head, d.kind === "fill" && c.fillHint);
  return renderScene(
    <Stage look={look} height={height} pad={`${PAD_TOP}px ${PAD_X}px ${PAD_BOTTOM}px`}>
      <Header look={look} theme={d.theme} title={d.title} chips={d.chips} />
      <div style={{ display: "flex", marginTop: 26, flexShrink: 0 }}>
        <Text text={d.prompt} size={prompt.size} lines={prompt.lines} color={look.fg} />
      </div>
      {body}
    </Stage>,
    { width: W, height },
    alt,
  );
}

export interface RevealData {
  theme: SceneTheme;
  title?: string;
  chips: string[];
  prompt: string;
  options: string[];
  shapes: ShapeName[];
  /** Indexes of the right option(s). */
  correct: number[];
  /** Who picked each option (battle): up to 6 avatars per tile, then "+N". */
  picks?: Person[][];
  /** How many picked each option; defaults to the number of `picks`. Drawn as whole numbers ≥ 0 (NaN counts as 0). */
  counts?: number[];
  /** Share per option, 0–100 (daily question: no avatars). */
  percents?: number[];
  /** The player's own pick (solo quiz); null when they gave none. A wrong or missing pick turns the summary pill pink. */
  mine?: number | null;
  /** The result pill, e.g. "3 van 5 goed". */
  summary: string;
}

/** A count or share as drawn: a whole number, 0 or more (NaN, Infinity and negatives count as 0). */
const whole = (n: number | undefined) => (Number.isFinite(n) ? Math.max(0, Math.round(n!)) : 0);
const pct = (p: number | undefined) => Math.min(100, whole(p));

/** The answer: wrong tiles flattened, the right one ringed and checked, with who picked what. */
export function revealScene(d: RevealData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const look = lookFor(d.theme);
  const options = d.options.map(drawable);
  const right = new Set(d.correct);
  const prompt = fitPrompt(drawable(d.prompt), PROMPT_LINES, 52);
  const g = gridFor(options);
  const count = (i: number) => {
    const n = d.counts?.[i] ?? d.picks?.[i]?.length;
    return n === undefined ? undefined : whole(n);
  };
  // The summary pill is mint, or pink when the player's own pick (solo quiz) was wrong or missing.
  const missed = d.mine !== undefined && (d.mine === null || !right.has(d.mine));
  const summaryW = Math.min(440, Math.ceil(pillWidth(d.summary, LABEL, true)));
  const height = Math.max(MIN_H, PAD_TOP + HEADER_H + 26 + prompt.height + 34 + gridHeight(options.length, g) + PAD_BOTTOM);
  const tiles = options.map((label, i) => {
    const ok = right.has(i);
    const mine = d.mine === i;
    const state: TileState = ok ? "correct" : "dim";
    const fg = ok ? undefined : look.dim.fg;
    const n = count(i);
    const top = (
      <>
        {d.picks && !d.percents ? <AvatarStack people={d.picks[i] ?? []} max={6} size={44} ring={ok ? P.white : look.ring} /> : null}
        {d.percents ? (
          <span style={{ fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 44, lineHeight: 1, color: fg }}>{pct(d.percents[i])}%</span>
        ) : n !== undefined ? (
          <span style={{ fontFamily: FONT_HEAD, fontWeight: 700, fontSize: TEXT, lineHeight: 1, color: fg }}>{n}</span>
        ) : null}
        {mine ? <Pill text={c.you} tone={ok ? TONES.white : look.accent} size={LABEL} /> : null}
        {ok || mine ? <Mark ok={ok} size={44} /> : null}
      </>
    );
    return <AnswerTile key={i} shape={shapeAt(d.shapes, i)} label={label} width={COL_W} height={g.tileH} font={g.font} lines={g.lines} look={look} state={state} shapeSize={g.shapeSize} top={top} />;
  });
  // Per option: the shape and the tally first, so a cut only shortens the answer and the names.
  const per = d.options.map((o, i) => {
    const n = count(i);
    const tally = d.percents ? `${pct(d.percents[i])}%` : n !== undefined ? c.votes(n) : "";
    const who = d.percents ? "" : (d.picks?.[i] ?? []).map((p) => p.name).join(", ");
    return `${c.shapes[shapeAt(d.shapes, i)]}${tally ? `, ${tally}` : ""}: ${o}${who ? ` (${who})` : ""}`;
  });
  // The right answer, the score and the player's pick come before the list, which is cut first.
  const alt = altWithList(
    [
      d.title,
      d.chips.join(", "),
      d.prompt,
      c.rightAnswer(d.correct.map((i) => d.options[i]).filter(Boolean).join(" / ")),
      d.summary,
      d.mine != null && d.options[d.mine] !== undefined && c.yourPick(d.options[d.mine]!),
    ],
    c.answers,
    per,
  );
  return renderScene(
    <Stage look={look} height={height} pad={`${PAD_TOP}px ${PAD_X}px ${PAD_BOTTOM}px`}>
      <Header look={look} theme={d.theme} title={d.title} chips={d.chips} right={<Pill text={d.summary} tone={missed ? TONES.pink : TONES.mint} icon={missed ? "x" : "check"} maxWidth={summaryW} />} rightWidth={summaryW} />
      <div style={{ display: "flex", marginTop: 26, flexShrink: 0 }}>
        <Text text={d.prompt} size={prompt.size} lines={prompt.lines} color={look.fg} />
      </div>
      <TileGrid>{tiles}</TileGrid>
    </Stage>,
    { width: W, height },
    alt,
  );
}

/** "Jouw antwoord" or "Goed antwoord": a label over the answer, with a mark. */
function AnswerPanel({ label, text, tone, ok, font, lines, height }: { label: string; text: string; tone: TileStyle; ok: boolean; font: number; lines: number; height: number }) {
  const onWhite = tone.bg === P.white;
  return (
    <Slab shade={tone.shade} lip={9} radius={28} outer={{ height, flexShrink: 0 }} face={{ alignItems: "center", gap: 20, boxSizing: "border-box", padding: "0 28px", background: tone.bg, color: tone.fg }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1, minWidth: 0 }}>
        <Line text={label} size={LABEL} weight={800} style={{ opacity: 0.85 }} />
        <Text text={text} size={font} lines={lines} family="body" />
      </div>
      <Mark ok={ok} size={56} solid={onWhite} />
    </Slab>
  );
}

export interface AnswerData {
  theme: SceneTheme;
  chips: string[];
  prompt: string;
  /** What the player typed or ordered, and the right answer, as one line each. */
  yours: string;
  right: string;
  correct: boolean;
}

/** A typed or ordered answer checked: "Jouw antwoord" and "Goed antwoord". */
export function answerScene(d: AnswerData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const look = lookFor(d.theme);
  // The feedback replaces the question picture, so the prompt stays readable in full.
  const prompt = fitPrompt(drawable(d.prompt), 6, 52);
  const width = INNER - 2 * 28 - 20 - 56;
  const texts = [drawable(d.yours) || "-", drawable(d.right) || "-"];
  const font = Math.min(...texts.map((t) => fitText(t, { family: "body", width, max: 44, min: TEXT, lines: 2 }).size));
  const lines = Math.max(1, ...texts.map((t) => Math.min(2, lineCount(t, "body", font, width))));
  const panelH = 2 * 20 + LABEL + 6 + Math.ceil(lines * font * 1.12);
  const result = d.correct ? { text: c.correct, tone: TONES.mint, icon: "check" as const } : { text: c.wrong, tone: TONES.pink, icon: "x" as const };
  const resultW = Math.ceil(pillWidth(result.text, LABEL, true));
  const height = Math.max(560, PAD_TOP + HEADER_H + 26 + prompt.height + 34 + 2 * panelH + GAP + 9 + PAD_BOTTOM);
  return renderScene(
    <Stage look={look} height={height} pad={`${PAD_TOP}px ${PAD_X}px ${PAD_BOTTOM}px`}>
      <Header look={look} theme={d.theme} chips={d.chips} right={<Pill text={result.text} tone={result.tone} icon={result.icon} />} rightWidth={resultW} />
      <div style={{ display: "flex", marginTop: 26, flexShrink: 0 }}>
        <Text text={d.prompt} size={prompt.size} lines={prompt.lines} color={look.fg} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: GAP + 9, marginTop: "auto", flexShrink: 0 }}>
        <AnswerPanel label={c.yours} text={texts[0]!} tone={d.correct ? TONES.mint : TONES.pink} ok={d.correct} font={font} lines={lines} height={panelH} />
        <AnswerPanel label={c.right} text={texts[1]!} tone={TONES.white} ok font={font} lines={lines} height={panelH} />
      </div>
    </Stage>,
    { width: W, height },
    sentences(d.chips.join(", "), d.prompt, d.correct ? c.correct : c.wrong, `${c.yours}: ${d.yours}`, `${c.right}: ${d.right}`),
  );
}
