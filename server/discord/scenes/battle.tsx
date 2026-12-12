/** The battle lobby (code, players, host crown) and the final podium, on the battle stage. */
import type { ReactNode } from "react";
import { drawable } from "../../og/render";
import { copy, type Loc } from "../i18n";
import { Avatar, Icon, IconTile, Inset, Line, More, Pills, Slab, Stage, TONES, Text, nameOf } from "./parts";
import { renderScene, sentences } from "./render";
import { FONT_HEAD, LABEL, LOOKS, P, TEXT, W, fitText, lineCount } from "./theme";
import type { Person, Scene } from "./types";

const look = LOOKS.stage;
const PAD_X = 48;
const INNER = W - 2 * PAD_X;
const glass = { bg: look.glass, shade: "", fg: look.fg };
const LIPS = [P.pinkShade, P.blueShade, P.goldShade, P.mintShade];

/** The host's crown, on the avatar's shoulder. */
function Crowned({ children, crown, size }: { children: ReactNode; crown: boolean; size: number }) {
  const badge = Math.round(size * 0.42);
  return (
    <div style={{ position: "relative", display: "flex", width: size, height: size, flexShrink: 0 }}>
      {children}
      {crown ? (
        <div
          style={{
            position: "absolute",
            right: -Math.round(badge * 0.25),
            top: -Math.round(badge * 0.3),
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: badge,
            height: badge,
            borderRadius: 999,
            background: P.gold,
            border: `4px solid ${look.ring}`,
          }}
        >
          <Icon name="crown" color={P.ink} size={Math.round(badge * 0.58)} stroke={2.8} />
        </div>
      ) : null}
    </div>
  );
}

/** Everyone in the lobby: names under big avatars for a few, a grid of 20 for a crowd. */
function Players({ players, hostId, empty }: { players: Person[]; hostId: string; empty: string }) {
  if (!players.length)
    return (
      <div style={{ display: "flex", alignItems: "center", height: 104, boxSizing: "border-box", padding: "0 32px", borderRadius: 28, border: `4px dashed ${look.sub}` }}>
        <Line text={empty} size={TEXT} color={look.sub} />
      </div>
    );
  if (players.length <= 6)
    return (
      <div style={{ display: "flex", gap: 9 }}>
        {players.map((p) => (
          <div key={p.id} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, width: 176 }}>
            <Crowned crown={p.id === hostId} size={104}>
              <Avatar person={p} size={104} ring={P.white} />
            </Crowned>
            <Line text={nameOf(p)} size={TEXT} color={look.fg} style={{ maxWidth: 176 }} />
          </div>
        ))}
      </div>
    );
  const slots = players.length > 20 ? players.slice(0, 19) : players;
  const cells = [
    ...slots.map((p) => (
      <Crowned key={p.id} crown={p.id === hostId} size={88}>
        <Avatar person={p} size={88} ring={P.white} />
      </Crowned>
    )),
    ...(players.length > 20 ? [<More key="more" n={players.length - 19} size={88} ring={P.white} />] : []),
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 24 }}>{cells.slice(0, 10)}</div>
      {cells.length > 10 ? <div style={{ display: "flex", gap: 24 }}>{cells.slice(10)}</div> : null}
    </div>
  );
}

const CARD_W = 430;
const CARD_PAD = 24;

/**
 * The address under the join code, never cut: as large as fits from 34 px down to the 30 px
 * floor, else just the host ("readers.windesheim.nl"), over two lines if even that is too wide.
 */
export function siteLine(site: string, width: number): { text: string; size: number; lines: number } {
  const fit = (text: string) => fitText(text, { family: "body", width, max: 34, min: LABEL, lines: 1 }).size;
  const full = drawable(site);
  const size = fit(full);
  if (lineCount(full, "body", size, width) <= 1) return { text: full, size, lines: 1 };
  const host = full.replace(/^[a-z][a-z\d+.-]*:\/\//i, "").split("/")[0]!;
  const hostSize = fit(host);
  return { text: host, size: hostSize, lines: Math.min(2, Math.max(1, lineCount(host, "body", hostSize, width))) };
}

/** The join code, one chunky tile per digit, and where to type it. */
function CodeCard({ code, site, label }: { code: string; site: string; label: string }) {
  const digits = [...drawable(code)].slice(0, 8);
  const tileW = Math.min(58, Math.floor((CARD_W - 2 * CARD_PAD - (digits.length - 1) * 8) / Math.max(1, digits.length)));
  const where = siteLine(site, CARD_W - 2 * CARD_PAD);
  return (
    <Slab
      shade={P.chunky}
      lip={10}
      radius={32}
      outer={{ width: CARD_W, height: 290, flexShrink: 0 }}
      face={{ flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18, boxSizing: "border-box", padding: `0 ${CARD_PAD}px`, background: P.white, color: P.ink }}
    >
      <Line text={label} size={LABEL} weight={800} color={P.muted} />
      <div style={{ display: "flex", gap: 8 }}>
        {digits.map((ch, i) => (
          <Slab
            key={i}
            shade={LIPS[i % LIPS.length]!}
            lip={7}
            radius={16}
            outer={{ width: tileW, height: 84 }}
            face={{ alignItems: "center", justifyContent: "center", background: P.lilac, fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 64, lineHeight: 1 }}
          >
            {ch}
          </Slab>
        ))}
      </div>
      <Text text={where.text} size={where.size} lines={where.lines} family="body" weight={800} color={P.muted} align="center" />
    </Slab>
  );
}

/** The countdown variant: the code makes way for "Klaar voor de start!". */
function ReadyCard({ text }: { text: string }) {
  return (
    <Slab
      shade={P.goldShade}
      lip={10}
      radius={32}
      outer={{ width: CARD_W, height: 290, flexShrink: 0 }}
      face={{ flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18, boxSizing: "border-box", padding: "0 30px", background: P.gold, color: P.ink }}
    >
      <Icon name="zap" color={P.ink} size={84} />
      <Text text={text} size={48} lines={2} align="center" weight={700} />
    </Slab>
  );
}

export interface LobbyData {
  title: string;
  chips: string[];
  players: Person[];
  hostId: string;
  code: string;
  site: string;
  /** The countdown before the first question. */
  ready: boolean;
}

/** The lobby: subject, settings, the join code and who's in. Always 680 high, so joins don't make the message jump. */
export function lobbyScene(d: LobbyData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const height = 680;
  const leftW = INNER - CARD_W - 40;
  const title = fitText(drawable(d.title), { family: "head", width: leftW, max: 60, min: TEXT, lines: 2 });
  const host = d.players.find((p) => p.id === d.hostId);
  const alt = sentences(
    `${c.battle}: ${d.title}`,
    d.chips.join(", "),
    d.ready ? c.ready : `${c.joinCode} ${d.code} (${d.site})`,
    d.players.length ? `${c.players(d.players.length)}: ${d.players.map((p) => (p === host ? `${p.name} (${c.host})` : p.name)).join(", ")}` : c.noPlayers,
  );
  return renderScene(
    <Stage look={look} height={height} pad={`44px ${PAD_X}px 44px`}>
      <div style={{ display: "flex", gap: 40, height: 300, flexShrink: 0 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 18, width: leftW, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <IconTile name="swords" tone={TONES.pink} size={56} />
            <Line text={c.battle} size={34} color={look.sub} />
          </div>
          <Text text={d.title} size={title.size} lines={title.lines} weight={700} color={look.fg} />
          <Pills items={d.chips.map((text) => ({ text, tone: glass }))} budget={leftW} />
        </div>
        {d.ready ? <ReadyCard text={c.ready} /> : <CodeCard code={d.code} site={d.site} label={c.joinCode} />}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Icon name="users" color={P.gold} size={38} />
          <Line text={c.players(d.players.length)} size={34} color={look.fg} />
        </div>
        <Players players={d.players} hostId={d.hostId} empty={c.noPlayers} />
      </div>
    </Stage>,
    { width: W, height },
    alt,
  );
}

const STEPS = [
  { place: 2, block: 150, avatar: 112, bg: "#A9B6CF", shade: "#8592AD" },
  { place: 1, block: 200, avatar: 132, bg: P.gold, shade: P.goldShade },
  { place: 3, block: 112, avatar: 112, bg: "#E59B62", shade: "#C07A45" },
];

export interface PodiumData {
  title: string;
  top: { person: Person; points: number }[];
  players: number;
}

/** The final podium: gold in the middle, silver and bronze beside it, avatars on top. */
export function podiumScene(d: PodiumData, loc: Loc): Promise<Scene> {
  const c = copy(loc).scenes;
  const height = 660;
  const colW = 340;
  const alt = sentences(
    `${c.final}: ${d.title}`,
    d.top.length ? d.top.map((t, i) => `${i + 1}. ${t.person.name}, ${c.points(t.points)}`).join("; ") : c.noWinners,
    c.players(d.players),
  );
  return renderScene(
    <Stage look={look} height={height} pad={`40px ${PAD_X}px 0`}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, flexShrink: 0 }}>
        <IconTile name="trophy" tone={TONES.gold} size={64} />
        <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
          <Line text={c.final} size={LABEL} color={look.sub} />
          <Line text={d.title} size={44} family="head" color={look.fg} />
        </div>
        <Pills items={[{ text: c.players(d.players), tone: glass, icon: "users" }]} budget={300} />
      </div>
      {d.top.length ? null : (
        <div style={{ display: "flex", justifyContent: "center", marginTop: 90 }}>
          <Line text={c.noWinners} size={TEXT} color={look.sub} />
        </div>
      )}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 22, marginTop: "auto" }}>
        {STEPS.map((s) => {
          const e = d.top[s.place - 1];
          return (
            <div key={s.place} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: colW }}>
              {e ? (
                <>
                  {s.place === 1 ? <Icon name="crown" color={P.gold} size={56} stroke={2.6} /> : null}
                  <Avatar person={e.person} size={s.avatar} ring={s.bg} />
                  <Line text={nameOf(e.person)} size={44} family="head" color={look.fg} style={{ marginTop: 10, maxWidth: colW }} />
                  <Line text={c.points(e.points)} size={TEXT} color={look.sub} style={{ marginBottom: 14, maxWidth: colW }} />
                </>
              ) : null}
              <Inset
                bg={s.bg}
                shade={s.shade}
                lip={14}
                radius="28px 28px 0 0"
                style={{ justifyContent: "center", width: 280, height: s.block, boxSizing: "border-box", paddingTop: 14, color: P.ink, fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 76, lineHeight: 1, opacity: e ? 1 : 0.35 }}
              >
                {s.place}
              </Inset>
            </div>
          );
        })}
      </div>
    </Stage>,
    { width: W, height },
    alt,
  );
}
