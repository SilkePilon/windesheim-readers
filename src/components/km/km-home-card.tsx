import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ArrowRight, CalendarDays } from "lucide-react";
import { BAND_COLOR, kmBand } from "@shared/km";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatKmDay, kmCountdown, sumCells } from "@/lib/km";
import { useKm } from "@/lib/queries";
import type { KmView } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Home: the active KM next to the continue card. A same-size skeleton while loading; nothing without a KM. */
export function KmHomeCard({ className }: { className?: string }) {
  const { data, isPending } = useKm();
  if (isPending) return <div aria-hidden className={cn("min-h-[180px] animate-pulse rounded-[24px] bg-muted", className)} />;
  if (!data?.km) return null;
  return <KmHomeCardView view={data} className={className} />;
}

/** Name, date and countdown, the overall Totaal as one coloured chip, "x van y geoefend" and Oefenen. Pure props. */
export function KmHomeCardView({ view, className }: { view: KmView; className?: string }) {
  const { t, i18n } = useTranslation();
  const km = view.km!;
  const cd = kmCountdown(km.daysTo);
  const sum = sumCells(view.cells);
  const band = kmBand(sum.correct, sum.answered);
  return (
    <Card className={cn("gap-4 p-5 md:p-6", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-extrabold tracking-wide text-muted-foreground uppercase">{t("km.home.eyebrow")}</p>
          <h2 className="font-heading text-xl leading-tight font-semibold text-balance">{km.name}</h2>
          <p className="inline-flex items-center gap-1.5 text-sm font-bold text-muted-foreground">
            <CalendarDays className="size-4 shrink-0" aria-hidden />
            <span className="first-letter:uppercase">{formatKmDay(km.date, i18n.language)}</span>
          </p>
        </div>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold whitespace-nowrap",
            cd.key === "today"
              ? "bg-primary text-primary-foreground"
              : cd.key === "past"
                ? "bg-muted text-muted-foreground"
                : "bg-secondary text-secondary-foreground",
          )}
        >
          {t(`km.countdown.${cd.key}`, { count: cd.count })}
        </span>
      </div>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {band === "none" ? (
            <span className="rounded-[12px] bg-track px-3 py-1.5 text-xs font-extrabold text-muted-foreground">
              {t("km.home.notYet")}
            </span>
          ) : (
            <span
              role="img"
              aria-label={t("km.home.score", { correct: sum.correct, answered: sum.answered })}
              className="rounded-[12px] px-3 py-1 font-heading tabular-nums"
              style={{ background: BAND_COLOR[band], color: "#0e1c28" }}
            >
              <span className="text-lg font-semibold">{sum.correct}</span>
              <small className="ml-1 text-xs font-semibold opacity-75">({sum.answered})</small>
            </span>
          )}
          <span className="text-sm font-bold text-muted-foreground tabular-nums">
            {t("km.home.practised", { practised: view.practised, total: view.totalQuestions })}
          </span>
        </div>
        <Button variant="chunky" size="xl" asChild>
          <Link to="/km">
            {t("km.home.cta")} <ArrowRight />
          </Link>
        </Button>
      </div>
    </Card>
  );
}
