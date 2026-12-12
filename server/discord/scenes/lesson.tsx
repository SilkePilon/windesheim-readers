/** A lesson's header, the next kennismeting and "Gekoppeld!", on the site's purple. */
import { Logo } from "../../og/cards";
import { drawable } from "../../og/render";
import { copy, type Loc } from "../i18n";
import { Avatar, Icon, IconTile, Line, Mark, Pills, Slab, Stage, TONES, Text, nameOf, type PillSpec } from "./parts";
import { renderScene, sentences } from "./render";
import { FONT_HEAD, INK, LABEL, LOOKS, P, TEXT, W, fitText, textWidth } from "./theme";
import type { Person, Scene } from "./types";

const look = LOOKS.purple;
const PAD_X = 48;
const INNER = W - 2 * PAD_X;
const glass = { bg: look.glass, shade: "", fg: look.fg };

export interface LessonData {
  code: string;
  title: string;
  reader: string;
  week: number | null;
  /** Glossary terms. */
  terms: number;
  /** Has a listening lesson. */
  audio: boolean;
}

/** The lesson code large on a white tile; reader, week, title and chips beside it. */
export function lessonScene(d: LessonData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const height = 460;
  const tile = 330;
  const textW = INNER - tile - 48;
  const code = drawable(d.code);
  const codeSize = Math.max(TEXT, Math.min(112, Math.floor((tile - 48) / Math.max(0.1, textWidth(code, "head", 1)))));
  const title = fitText(drawable(d.title), { family: "head", width: textW, max: 64, min: TEXT, lines: 3 });
  const kicker = [drawable(d.reader), d.week !== null ? c.week(d.week) : ""].filter(Boolean).join(" · ");
  const chips: PillSpec[] = [
    ...(d.terms > 0 ? [{ text: c.terms(d.terms), tone: TONES.white, icon: "book" as const }] : []),
    ...(d.audio ? [{ text: c.audio, tone: TONES.mint, icon: "headphones" as const }] : []),
  ];
  return renderScene(
    <Stage look={look} height={height}>
      <div style={{ display: "flex", alignItems: "center", gap: 48, flex: 1 }}>
        <Slab shade={P.chunky} lip={14} radius={44} outer={{ width: tile, height: tile, flexShrink: 0 }} face={{ flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 20, background: P.white }}>
          <IconTile name="book" tone={TONES.mint} size={96} />
          <Line text={code} size={codeSize} family="head" color={P.primary} style={{ maxWidth: tile - 40 }} />
        </Slab>
        <div style={{ display: "flex", flexDirection: "column", gap: 16, width: textW, minWidth: 0 }}>
          {kicker ? <Line text={kicker} size={34} color={look.sub} /> : null}
          <Text text={d.title} size={title.size} lines={title.lines} weight={700} color={look.fg} />
          {chips.length ? (
            <div style={{ display: "flex", marginTop: 6 }}>
              <Pills items={chips} budget={textW} size={32} />
            </div>
          ) : null}
        </div>
      </div>
    </Stage>,
    { width: W, height },
    sentences(`${d.code} ${d.title}`, kicker, d.terms > 0 && c.terms(d.terms), d.audio && c.audio),
  );
}

/** Practice score tones, like the quiz result: mint from 80 %, orange from 50 %, else pink. */
const scoreTone = (p: number) => (p >= 80 ? TONES.mint : p >= 50 ? { bg: "#FFA41B", shade: "#D68300", fg: INK } : TONES.pink);

function Countdown({ days, before, unit, today }: { days: number; before: string; unit: string; today: string }) {
  return (
    <Slab shade={P.goldShade} lip={12} radius={36} outer={{ width: 300, height: 236, flexShrink: 0 }} face={{ flexDirection: "column", alignItems: "center", justifyContent: "center", background: P.gold, color: INK }}>
      {days > 0 ? (
        <>
          {before ? <Line text={before} size={34} color={INK} /> : null}
          <span style={{ fontFamily: FONT_HEAD, fontWeight: 700, fontSize: days >= 1000 ? 80 : 112, lineHeight: 1 }}>{days}</span>
          <Line text={unit} size={TEXT} color={INK} />
        </>
      ) : (
        <Text text={today} size={60} lines={2} weight={700} align="center" color={INK} />
      )}
    </Slab>
  );
}

export interface KmData {
  name: string;
  /** Already formatted, e.g. "vr 19 dec". */
  date: string;
  daysLeft: number | null;
  /** `score`: the student's practice score in percent (0–100), null when not linked or not practised. */
  readers: { title: string; questions: number; score: number | null }[];
}

const KM_ROWS = 5;
const KM_ROW_H = 88;

/** The next kennismeting: name, date, a big countdown and one row per reader. */
export function kmScene(d: KmData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const shown = d.readers.slice(0, KM_ROWS);
  const more = d.readers.length - shown.length;
  const leftW = INNER - (d.daysLeft !== null ? 300 + 40 : 0);
  const name = fitText(drawable(d.name), { family: "head", width: leftW, max: 60, min: TEXT, lines: 2 });
  const listH = shown.length ? shown.length * KM_ROW_H + (shown.length - 1) * 14 + (more > 0 ? 14 + 40 : 0) : 46;
  const height = Math.max(480, 44 + 236 + 34 + listH + 9 + 44);
  const days = d.daysLeft === null ? null : Math.max(0, d.daysLeft);
  const alt = sentences(
    `${c.km}: ${d.name}, ${d.date}`,
    days !== null && (days > 0 ? `${c.countdownBefore} ${days} ${c.days(days)}`.trim() : c.today),
    d.readers.length
      ? `${c.readers}: ${d.readers.map((r) => `${r.title} (${[c.questions(r.questions), r.score !== null ? c.yourScore(Math.round(r.score)) : ""].filter(Boolean).join(", ")})`).join("; ")}`
      : c.noReaders,
  );
  return renderScene(
    <Stage look={look} height={height}>
      <div style={{ display: "flex", gap: 40, height: 236, flexShrink: 0 }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 14, width: leftW, minWidth: 0 }}>
          <Line text={c.km} size={LABEL} color={look.sub} style={{ letterSpacing: 2, textTransform: "uppercase" }} />
          <Text text={d.name} size={name.size} lines={name.lines} weight={700} color={look.fg} />
          <div style={{ display: "flex" }}>
            <Pills items={[{ text: d.date, tone: glass, icon: "calendar" }]} budget={leftW} size={34} />
          </div>
        </div>
        {days !== null ? <Countdown days={days} before={c.countdownBefore} unit={c.days(days)} today={c.today} /> : null}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 34 }}>
        {shown.length ? null : <Line text={c.noReaders} size={TEXT} color={look.sub} />}
        {shown.map((r, i) => {
          const score = r.score === null ? null : Math.max(0, Math.min(100, Math.round(r.score)));
          const tone = score === null ? null : scoreTone(score);
          return (
            <Slab key={i} shade={P.chunky} lip={8} radius={26} outer={{ height: KM_ROW_H }} face={{ alignItems: "center", gap: 18, boxSizing: "border-box", padding: "0 22px 0 16px", background: P.white, color: INK }}>
              <IconTile name="book" tone={TONES.blue} size={56} />
              <Line text={r.title} size={TEXT} color={INK} style={{ flex: 1 }} />
              <Line text={c.questions(r.questions)} size={LABEL} weight={800} color={P.muted} style={{ flexShrink: 0 }} />
              {tone && score !== null ? (
                <Slab
                  shade={tone.shade}
                  lip={5}
                  radius={999}
                  outer={{ flexShrink: 0 }}
                  face={{ alignItems: "center", height: 58, padding: "0 18px", background: tone.bg, color: tone.fg, fontFamily: FONT_HEAD, fontWeight: 700, fontSize: TEXT, lineHeight: 1 }}
                >
                  {score}%
                </Slab>
              ) : null}
            </Slab>
          );
        })}
        {more > 0 ? <Line text={c.more(more)} size={LABEL} color={look.sub} /> : null}
      </div>
    </Stage>,
    { width: W, height },
    alt,
  );
}

export interface LinkedData {
  person: Person;
  /** The site's name. */
  site: string;
}

/** "Gekoppeld!": the Discord avatar linked to the site's logo. */
export function linkedScene(d: LinkedData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const height = 500;
  const art = 200 + 26 + 76 + 26 + 200;
  const leftW = INNER - art - 40;
  const name = nameOf(d.person);
  const nameSize = fitText(name, { family: "head", width: leftW, max: 56, min: TEXT, lines: 1 }).size;
  return renderScene(
    <Stage look={look} height={height}>
      <div style={{ display: "flex", alignItems: "center", gap: 40, flex: 1 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, width: leftW, minWidth: 0 }}>
          <Line text={c.linked} size={88} family="head" color={look.fg} />
          <Line text={name} size={nameSize} family="head" color={P.gold} />
          <Text text={c.linkedTo(drawable(d.site))} size={TEXT} lines={2} family="body" color={look.sub} />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 26, flexShrink: 0 }}>
          <div style={{ position: "relative", display: "flex" }}>
            <Avatar person={d.person} size={200} ring={P.white} />
            <div style={{ position: "absolute", right: -6, bottom: -6, display: "flex", borderRadius: 999, border: `6px solid ${look.ring}` }}>
              <Mark ok size={62} />
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 76, height: 76, borderRadius: 999, background: "rgba(255,255,255,0.18)" }}>
            <Icon name="link" color={P.white} size={42} stroke={2.8} />
          </div>
          <Slab shade={P.chunky} lip={12} radius={48} outer={{ width: 200, height: 200 }} face={{ alignItems: "center", justifyContent: "center", background: P.white }}>
            <Logo size={150} />
          </Slab>
        </div>
      </div>
    </Stage>,
    { width: W, height },
    sentences(c.linked, `${d.person.name} ${c.linkedTo(d.site)}`),
  );
}
