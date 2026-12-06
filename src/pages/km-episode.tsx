import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronLeft, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/notice";
import { PageError, PageSpinner } from "@/components/page";
import { Cover, ListenView } from "@/components/listen/listen-view";
import { api, ApiError } from "@/lib/api";
import { celebrate } from "@/lib/celebrate";
import { episodeAudioSource } from "@/lib/listen";
import { qk, useInvalidateProgress, useKm } from "@/lib/queries";
import { EPISODE_DONE_SHARE } from "@/lib/episodes";
import type { EpisodeMeta } from "@/lib/types";
import { XP } from "@shared/game";

/** `/km/luisteren/:readerId/:week`: the weekly episode in the shared listen player. */
export default function KmEpisodePage() {
  const { t } = useTranslation();
  const { readerId: id = "", week: rawWeek = "" } = useParams();
  const week = Number.parseInt(rawWeek, 10);
  const { data: km } = useKm();
  const reader = km?.readers.find((r) => r.readerId === id);
  const { data, error, isError, isFetching, refetch } = useQuery({
    queryKey: qk.readerEpisode(id, week),
    queryFn: () => api.get<EpisodeMeta>(`/readers/${id}/episodes/${week}`),
    enabled: Number.isInteger(week),
    // Not ready / hidden are answers, not hiccups.
    retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 409)) && n < 1,
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id, week]);

  const status = error instanceof ApiError ? error.status : 0;
  let body;
  if (!Number.isInteger(week) || status === 404)
    body = <Notice tone="info" title={t("km.listen.episode.notFound")} action={<BackButton />} />;
  else if (status === 409)
    body = <Notice tone="info" title={t("km.listen.episode.notReady")} description={t("km.listen.episode.notReadyHint")} action={<BackButton />} />;
  else if (isError && !data) return <PageError title={t("km.listen.episode.loadFailed")} onRetry={() => void refetch()} retrying={isFetching} />;
  else if (!data) return <PageSpinner />;
  else body = <EpisodePlayer key={`${id}:${week}`} readerId={id} ep={data} />;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-4 md:px-8 md:py-8">
      <header className="mb-5 flex items-center gap-3">
        <Button asChild variant="chunky-surface" size="icon-xl" className="[--press:3px]">
          <Link to="/km" aria-label={t("km.listen.episode.back")}>
            <ChevronLeft strokeWidth={2.5} />
          </Link>
        </Button>
        <div className="min-w-0">
          {reader && (
            <p lang="nl" className="truncate text-sm font-semibold text-muted-foreground">
              {reader.subject}
            </p>
          )}
          <h1 className="font-heading text-2xl leading-tight font-semibold">
            {Number.isInteger(week) ? t("km.listen.episode.week", { week }) : t("km.listen.episode.badge")}
          </h1>
        </div>
      </header>
      {body}
    </div>
  );
}

function BackButton() {
  const { t } = useTranslation();
  return (
    <Button asChild variant="chunky" size="lg">
      <Link to="/km">{t("km.listen.episode.back")}</Link>
    </Button>
  );
}

function EpisodePlayer({ readerId, ep }: { readerId: string; ep: EpisodeMeta }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const invalidate = useInvalidateProgress();
  // Memoized on the audio itself, not the query object: a refetch with the same chapters keeps the player.
  const version = `${ep.version}:${ep.chapters.map((c) => `${c.n}:${c.durationMs}`).join(",")}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const source = useMemo(() => episodeAudioSource(readerId, ep), [readerId, ep.week, version]);
  const weekLabel = t("km.listen.episode.week", { week: ep.week });
  const { data: km } = useKm();
  const [ended, setEnded] = useState(false);
  // The KM view carries resume points and progress: refresh it when leaving the player (not while playing).
  useEffect(() => () => void qc.invalidateQueries({ queryKey: qk.km }), [qc]);
  const next = km?.episodes.find((e) => e.readerId === readerId)?.episodes.find((e) => e.week > ep.week);
  return (
    <div className="flex flex-col gap-4">
      <ListenView
        source={source}
        header={({ playing }) => <Cover code={`W${ep.week}`} title={ep.title} playing={playing} badge={t("km.listen.episode.badge")} />}
        meta={{ title: `${weekLabel} · ${ep.title}`, artist: "Windesheim Readers" }}
        awarded={ep.totalMs > 0 && ep.listenMs >= EPISODE_DONE_SHARE * ep.totalMs}
        xp={XP.episodeListen}
        xpHint={t("km.listen.episode.xpHint", { xp: XP.episodeListen })}
        onProgress={(body) => {
          qc.setQueryData<EpisodeMeta>(qk.readerEpisode(readerId, ep.week), (old) => (old ? { ...old, listenMs: body.listenMs } : old));
        }}
        onAward={(award) => {
          celebrate(award);
          invalidate();
        }}
        onEnded={() => setEnded(true)}
      />
      {ended && next && (
        <Card className="flex-row items-center gap-3 px-4 py-4">
          <p className="min-w-0 flex-1 text-[15px] leading-tight font-bold break-words">
            {t("km.listen.episode.nextTitle", { week: next.week, title: next.title })}
          </p>
          <Button asChild variant="chunky" size="icon-xl" className="shrink-0 rounded-full">
            <Link to={`/km/luisteren/${readerId}/${next.week}`} aria-label={t("km.listen.episode.playNext")}>
              <Play className="ml-0.5 fill-current" />
            </Link>
          </Button>
        </Card>
      )}
    </div>
  );
}
