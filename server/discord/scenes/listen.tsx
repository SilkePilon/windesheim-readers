/** Listening together: the now-playing panel and the "Klaar!" picture, on the site's purple. */
import type { ReactNode } from "react";
import { drawable } from "../../og/render";
import { copy, type Loc } from "../i18n";
import { AvatarStack, Icon, IconTile, Line, Segments, Slab, Stage, TONES, Text } from "./parts";
import { renderScene, sentences } from "./render";
import { LABEL, LOOKS, P, TEXT, W, fitText, textWidth } from "./theme";
import type { Person, Scene } from "./types";

const look = LOOKS.purple;
const HEIGHT = 500;
const COVER = 340;
const TEXT_W = W - 2 * 48 - COVER - 48;

/** A round badge on the cover's corner: paused, checkpoint or done. */
function Badge({ icon, tone }: { icon: "pause" | "brain" | "check"; tone: { bg: string; shade: string; fg: string } }) {
  return (
    <Slab shade={tone.shade} lip={6} radius={999} outer={{ width: 92, height: 92 }} face={{ alignItems: "center", justifyContent: "center", background: tone.bg }}>
      <Icon name={icon} color={tone.fg} size={50} stroke={3} />
    </Slab>
  );
}

/** The cover tile: headphones over the lesson code or "Week N". */
function Cover({ text, badge }: { text: string; badge?: ReactNode }) {
  const t = drawable(text);
  const size = Math.max(TEXT, Math.min(96, Math.floor((COVER - 44) / Math.max(0.1, textWidth(t, "head", 1)))));
  return (
    <Slab shade={P.chunky} lip={14} radius={44} outer={{ width: COVER, height: COVER, flexShrink: 0 }} face={{ flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 22, background: P.white }}>
      <IconTile name="headphones" tone={TONES.primary} size={128} />
      <Line text={t} size={size} family="head" color={P.primary} style={{ maxWidth: COVER - 40 }} />
      {badge ? <div style={{ position: "absolute", right: -20, top: -20, display: "flex" }}>{badge}</div> : null}
    </Slab>
  );
}

function Panel({ cover, badge, kicker, title, children }: { cover: string; badge?: ReactNode; kicker: string; title: string; children: ReactNode }) {
  const t = fitText(drawable(title), { family: "head", width: TEXT_W, max: 58, min: TEXT, lines: 2 });
  return (
    <Stage look={look} height={HEIGHT}>
      <div style={{ display: "flex", alignItems: "center", gap: 48, flex: 1 }}>
        <Cover text={cover} badge={badge} />
        <div style={{ display: "flex", flexDirection: "column", width: TEXT_W, minWidth: 0 }}>
          <Line text={kicker} size={LABEL} color={look.sub} style={{ letterSpacing: 2, textTransform: "uppercase" }} />
          <div style={{ display: "flex", marginTop: 10 }}>
            <Text text={title} size={t.size} lines={t.lines} weight={700} color={look.fg} />
          </div>
          {children}
        </div>
      </div>
    </Stage>
  );
}

export interface NowPlayingData {
  /** The lesson code or "Week N". */
  cover: string;
  title: string;
  /** 1-based. */
  part: number;
  parts: number;
  listeners: Person[];
  paused: boolean;
  checkpoint: boolean;
}

/** What's playing: cover, title, "Deel 2 van 7", the parts as segments and who's listening. */
export function nowPlayingScene(d: NowPlayingData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const kicker = d.checkpoint ? c.checkpoint : d.paused ? c.paused : c.nowPlaying;
  const badge = d.checkpoint ? <Badge icon="brain" tone={TONES.gold} /> : d.paused ? <Badge icon="pause" tone={TONES.gold} /> : undefined;
  const alt = sentences(
    `${kicker}: ${d.title} (${d.cover})`,
    c.part(d.part, d.parts),
    d.listeners.length > 0 && `${c.listeners(d.listeners.length)}: ${d.listeners.map((p) => p.name).join(", ")}`,
  );
  return renderScene(
    <Panel cover={d.cover} badge={badge} kicker={kicker} title={d.title}>
      <Line text={c.part(d.part, d.parts)} size={TEXT} color={look.fg} style={{ marginTop: 14 }} />
      <div style={{ display: "flex", marginTop: 22 }}>
        <Segments total={d.parts} current={d.part} />
      </div>
      {d.listeners.length ? (
        <div style={{ display: "flex", alignItems: "center", gap: 18, marginTop: 30 }}>
          <AvatarStack people={d.listeners} max={7} size={62} ring={look.ring} />
          <Line text={c.listeners(d.listeners.length)} size={34} color={look.sub} />
        </div>
      ) : null}
    </Panel>,
    { width: W, height: HEIGHT },
    alt,
  );
}

export interface ListenEndData {
  cover: string;
  title: string;
  parts: number;
}

/** Finished: every part filled and a check on the cover. */
export function listenEndScene(d: ListenEndData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  return renderScene(
    <Panel cover={d.cover} badge={<Badge icon="check" tone={TONES.mint} />} kicker={c.listenDone} title={d.title}>
      <Line text={c.allParts(d.parts)} size={TEXT} color={look.fg} style={{ marginTop: 14 }} />
      <div style={{ display: "flex", marginTop: 22 }}>
        <Segments total={d.parts} current={d.parts} done />
      </div>
    </Panel>,
    { width: W, height: HEIGHT },
    sentences(c.listenDone, `${d.title} (${d.cover})`, c.allParts(d.parts)),
  );
}
