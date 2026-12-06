import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Headphones, Play } from "lucide-react";
import { Card } from "@/components/ui/card";
import { EpisodeList } from "@/components/km/episode-list";
import { formatClock } from "@/lib/listen";
import { durationMinutes } from "@/lib/episodes";
import { useKm } from "@/lib/queries";
import { cn } from "@/lib/utils";

const chip = (on: boolean) =>
  cn(
    "inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-extrabold whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    on ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent",
  );

/** The Luisteren tab: "Verder luisteren", reader chips and one section of weekly episodes per KM reader. */
export function KmListen() {
  const { t } = useTranslation();
  const { data } = useKm();
  const [readerId, setReaderId] = useState("");
  if (!data) return null;

  const readers = data.readers;
  const byReader = new Map(data.episodes.map((e) => [e.readerId, e.episodes]));
  const resumeEp = data.resume ? byReader.get(data.resume.readerId)?.find((e) => e.week === data.resume!.week) : undefined;
  const resumeReader = data.resume ? readers.find((r) => r.readerId === data.resume!.readerId) : undefined;
  const shown = readerId ? readers.filter((r) => r.readerId === readerId) : readers;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {data.resume && resumeEp && resumeReader && (
        <Link
          to={`/km/luisteren/${data.resume.readerId}/${data.resume.week}`}
          className="block rounded-[26px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Card className="flex-row items-center gap-3 px-4 py-4 hover:bg-muted sm:px-5">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#c43fe0] text-white shadow-[0_3px_0_#9a2bb3]">
              <Play className="ml-0.5 size-5 fill-current" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-extrabold tracking-wide text-muted-foreground uppercase">{t("km.listen.continue")}</span>
              <span className="block text-[15px] leading-tight font-bold break-words">
                <span lang="nl" className="font-heading text-muted-foreground">{resumeReader.subject}</span> · {t("km.listen.episodes.week", { week: resumeEp.week })} · {resumeEp.title}
              </span>
              <span className="mt-0.5 block text-xs font-semibold text-muted-foreground tabular-nums">
                {t("km.listen.continueAt", { time: formatClock(resumeEp.positionMs) })}
              </span>
            </span>
          </Card>
        </Link>
      )}

      <div role="group" aria-label={t("km.listen.filterLabel")} className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0">
        <div className="flex w-max gap-2">
          <button type="button" aria-pressed={!readerId} className={chip(!readerId)} onClick={() => setReaderId("")}>
            {t("km.listen.all")}
          </button>
          {readers.map((r) => (
            <button key={r.readerId} type="button" aria-pressed={readerId === r.readerId} className={chip(readerId === r.readerId)} onClick={() => setReaderId(readerId === r.readerId ? "" : r.readerId)}>
              <span lang="nl" className="sm:hidden">{r.code}</span>
              <span lang="nl" className="hidden sm:inline">{r.subject}</span>
            </button>
          ))}
        </div>
      </div>

      {shown.map((r) => {
        const eps = byReader.get(r.readerId) ?? [];
        const minutes = eps.reduce((a, e) => a + durationMinutes(e.durationSec), 0);
        const header = (
          <h2 className="flex items-center gap-2 px-2 font-heading text-lg font-semibold">
            <Headphones className="size-5 shrink-0 text-[#c43fe0]" aria-hidden />
            <span lang="nl" className="min-w-0 flex-1 break-words">{r.subject}</span>
            {eps.length > 0 && <span className="text-sm font-semibold text-muted-foreground tabular-nums">{t("km.listen.totalMinutes", { n: minutes })}</span>}
          </h2>
        );
        return eps.length ? (
          <EpisodeList key={r.readerId} readerId={r.readerId} episodes={eps} header={header} />
        ) : (
          <Card key={r.readerId} className="gap-2 px-3 py-4 sm:px-4">
            {header}
            <p className="px-2 text-sm font-semibold text-muted-foreground">{t("km.listen.noAudio")}</p>
          </Card>
        );
      })}
    </div>
  );
}
