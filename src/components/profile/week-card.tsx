import { useTranslation } from "react-i18next";
import { Flame } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { ProfileOverview } from "@/lib/types";
import { cn } from "@/lib/utils";

// Day keys are Amsterdam calendar days; noon UTC names the same weekday everywhere.
const weekdayName = (day: string, lng: string, weekday: "short" | "long") =>
  new Intl.DateTimeFormat(lng, { weekday, timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** "Deze week": a flame bubble per day you studied, Monday to Sunday, with today ringed. */
export function WeekCard({ data, streak, weekXp }: { data: ProfileOverview | undefined; streak: number; weekXp: number }) {
  const { t, i18n } = useTranslation();
  const studied = data?.week.filter((d) => d.xp > 0).length ?? 0;
  return (
    <Card className="gap-0 px-4 py-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-heading text-base font-semibold">{t("profile.thisWeek")}</h2>
        {streak > 0 && (
          <span className="inline-flex items-center gap-1 text-[13px] font-extrabold text-muted-foreground">
            <Flame aria-hidden className="size-3.5 text-warning-shade dark:text-warning" strokeWidth={2.6} />
            {t("profile.streakDays", { count: streak })}
          </span>
        )}
      </div>

      {data ? (
        <ul aria-label={t("profile.thisWeek")} className="mt-3 grid grid-cols-7 gap-1.5 text-center">
          {data.week.map(({ day, xp }) => {
            const state = xp > 0 ? "done" : day > data.today ? "future" : "missed";
            const today = day === data.today;
            const label = `${weekdayName(day, i18n.language, "long")}, ${
              state === "done" ? t("profile.dayStudied", { xp }) : state === "missed" ? t("profile.dayNotStudied") : t("profile.dayToCome")
            }`;
            return (
              <li
                key={day}
                role="listitem"
                aria-label={label}
                data-state={state}
                data-today={today || undefined}
                className={cn("flex flex-col items-center gap-1.5 text-xs font-extrabold text-muted-foreground", today && "text-foreground")}
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid aspect-square w-full max-w-[46px] place-items-center rounded-full",
                    state === "done" && "bg-warning text-white shadow-[inset_0_-4px_0_var(--warning-shade)]",
                    state === "missed" && "bg-track",
                    state === "future" && "border-2 border-dashed border-track",
                    today && "outline-3 outline-offset-3 outline-warning",
                  )}
                >
                  {state === "done" && <Flame className="size-[45%]" strokeWidth={2.6} />}
                </span>
                <span aria-hidden>{weekdayName(day, i18n.language, "short").replace(".", "")}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div aria-hidden className="mt-3 grid animate-pulse grid-cols-7 gap-1.5 motion-reduce:animate-none">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="flex flex-col items-center gap-1.5">
              <span className="aspect-square w-full max-w-[46px] rounded-full bg-track" />
              <span className="h-3 w-5 rounded bg-track" />
            </div>
          ))}
        </div>
      )}

      {data && (
        <div className="mt-3.5 flex flex-wrap justify-between gap-x-3 gap-y-1 border-t-2 border-background pt-3 text-[13px] font-bold text-muted-foreground">
          <span>{t("profile.daysStudied", { n: studied })}</span>
          <span>{t("profile.weekXp", { n: weekXp.toLocaleString(i18n.language) })}</span>
        </div>
      )}
    </Card>
  );
}
