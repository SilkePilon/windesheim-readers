import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Notice } from "@/components/notice";
import { setLocale } from "@/lib/i18n";
import { useBattleSocket } from "@/pages/battle/use-battle-socket";
import { Lobby, Play, Results, StageLogo, StartCountdown } from "@/pages/battle/stage";
import { battleErrorCopy } from "@/pages/battle/error-copy";
import { useActivityCopy } from "./copy";
import { ActivitySetup } from "./setup";
import { connectIdentity, type ActivityIdentity } from "./discord";

/** Discord's safe areas (mobile notch, call controls) around the whole game. */
const SAFE = "pt-[var(--discord-safe-area-inset-top,0px)] pb-[var(--discord-safe-area-inset-bottom,0px)] pl-[var(--discord-safe-area-inset-left,0px)] pr-[var(--discord-safe-area-inset-right,0px)]";

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className={`dark stage flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground ${SAFE}`}>
      <StageLogo className="size-14" />
      {children}
    </div>
  );
}

export function ActivityApp() {
  const c = useActivityCopy();
  const [id, setId] = useState<ActivityIdentity | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailure(null);
    connectIdentity()
      .then((identity) => {
        if (!live) return;
        if (identity.locale) setLocale(identity.locale);
        setId(identity);
      })
      .catch((err: unknown) => live && setFailure(err instanceof Error ? err.message : "FAILED"));
    return () => {
      live = false;
    };
  }, [attempt]);

  if (failure)
    return (
      <Centered>
        <p className="max-w-sm font-heading text-lg font-semibold">{failure === "NOT_IN_DISCORD" ? c.notInDiscord : failure === "NOT_CONFIGURED" ? c.notConfigured : c.failed}</p>
        {failure !== "NOT_IN_DISCORD" && (
          <Button variant="chunky" onClick={() => setAttempt((n) => n + 1)}>
            {c.retry}
          </Button>
        )}
      </Centered>
    );
  if (!id)
    return (
      <Centered>
        <Spinner className="size-7" />
        <p className="text-sm text-white/70">{c.connecting}</p>
      </Centered>
    );
  return <ActivityBattle id={id} />;
}

function ActivityBattle({ id }: { id: ActivityIdentity }) {
  const { t, i18n } = useTranslation();
  const c = useActivityCopy();
  const [me, setMe] = useState<{ id: string; name: string; guest: boolean } | null>(null);
  const [setup, setSetup] = useState(false);
  const [answer, setAnswer] = useState<{ index: number; value: unknown } | null>(null);
  const b = useBattleSocket({
    path: "/api/discord/activity/ws",
    hello: () => ({ t: "auth", token: id.token, instanceId: id.instanceId, channelId: id.channelId, guildId: id.guildId }),
    onOther: (msg) => {
      if (msg.t === "hello") setMe(msg.me as { id: string; name: string; guest: boolean });
      if (msg.t === "setup") setSetup(true);
    },
  });
  const { send, open: connect } = b;

  // Open the socket right away: the server joins us to this call's battle, or asks for setup.
  useEffect(() => connect(), [connect]);

  useEffect(() => {
    if (b.room) setSetup(false);
    else setAnswer(null);
  }, [b.room]);

  const room = b.room;
  const meId = me?.id;
  const isHost = !!room && room.hostId === meId;
  const isPlayer = !!room && room.players.some((p) => p.id === meId);
  const error = b.error && b.error !== "BAD_MESSAGE" ? b.error : null;
  const errorCopy = error ? battleErrorCopy(i18n, error) : null;

  // Back to the start: reconnecting re-authenticates and lands in a battle or the setup.
  const again = () => {
    b.leave("leave");
    setSetup(false);
    setTimeout(connect, 50);
  };

  let body;
  let progress: number | undefined;
  if (!room) {
    body = setup ? (
      <ActivitySetup id={id} onCreate={(lessonIds, count, hostPlays) => send({ t: "create", lessonIds, count, hostPlays })} />
    ) : (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <Spinner className="size-7" />
        <p className="text-sm text-white/70">{c.waiting}</p>
      </div>
    );
  } else if (room.state === "countdown") {
    body = b.countdown ? <StartCountdown endsAt={b.countdown.endsAt} durationMs={b.countdown.durationMs} /> : <Spinner className="m-auto size-7" />;
  } else if (room.state === "lobby") {
    body = (
      <Lobby
        room={room}
        meId={meId}
        isHost={isHost}
        isPlayer={isPlayer}
        onStart={() => send({ t: "start" })}
        onKick={(playerId) => send({ t: "kick", playerId })}
        onSettings={(settings) => send({ t: "settings", settings })}
        siteUrl={id.siteUrl}
      />
    );
  } else if (room.state === "ended" && b.end) {
    progress = 1;
    body = <Results end={b.end} meId={meId} onPlayAgain={again} />;
  } else if (b.question) {
    const q = b.question;
    const reveal = b.reveal?.index === q.index ? b.reveal : null;
    progress = (q.index + (reveal ? 1 : 0)) / q.total;
    const picked = answer?.index === q.index ? answer.value : undefined;
    body = (
      <Play
        room={room}
        question={q}
        reveal={reveal}
        progress={b.progress}
        meId={meId}
        isHost={isHost}
        isPlayer={isPlayer}
        answer={picked}
        answered={b.answeredIndex === q.index}
        onAnswer={(value) => {
          if (picked !== undefined || reveal) return;
          setAnswer({ index: q.index, value });
          send({ t: "answer", index: q.index, answer: value });
        }}
        onNext={() => send({ t: "next" })}
      />
    );
  } else body = <Spinner className="m-auto size-7" />;

  const pct = progress == null ? null : Math.round(progress * 100);
  return (
    <div className={`dark stage flex min-h-dvh flex-col bg-background text-foreground ${SAFE}`}>
      {pct !== null && (
        <div className="mx-auto w-full max-w-5xl px-4 pt-3">
          <div className="h-3 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("battle.title")}>
            <div className="h-full rounded-full bg-gold transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-4">
        {errorCopy && error !== "CLOSED" && <Notice tone="warning" variant="inset" title={errorCopy.title} description={errorCopy.description} className="mb-4" />}
        {error === "CLOSED" && !room ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <p className="font-heading text-lg font-semibold">{errorCopy?.title}</p>
            <Button variant="chunky" onClick={again}>
              {c.retry}
            </Button>
          </div>
        ) : (
          body
        )}
        {me?.guest && !room && setup && <p className="mt-4 text-center text-xs text-white/60">{c.guest}</p>}
      </main>
    </div>
  );
}
