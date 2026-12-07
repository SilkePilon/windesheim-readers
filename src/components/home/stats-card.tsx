import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Flame, Star, Zap } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { Me } from "@/lib/types";
import { DAILY_XP_GOAL } from "@shared/game";
import { cn } from "@/lib/utils";

/** Streak, level and XP in one row, with today's XP goal underneath. */
export function StatsCard({ stats: s, className }: { stats: Me["stats"]; className?: string }) {
  const { t } = useTranslation();
  const today = Math.min(s.todayXp, DAILY_XP_GOAL);
  const pct = today / DAILY_XP_GOAL;
  return (
    <Card className={cn("gap-3 px-3.5 py-3.5 md:gap-4 md:px-4 md:py-4", className)}>
      <dl className="grid grid-cols-3 gap-2">
        <Stat
          label={t("home.streak")}
          icon={<Flame className={cn("text-warning-shade dark:text-warning", s.activeToday && "fill-current")} />}
          value={s.streak}
        />
        <Stat label={t("home.level")} icon={<Star className="fill-current text-primary" />} value={s.level} />
        <Stat
          label={t("home.xp")}
          icon={<Zap className="fill-current text-success-shade dark:text-success" />}
          value={s.xp}
        />
      </dl>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3 text-sm font-bold">
          <h2 className="font-heading text-[15px] font-semibold">{t("home.dailyGoal")}</h2>
          <span className="text-muted-foreground tabular-nums">
            {pct >= 1 ? t("home.dailyGoalDone") : `${today} / ${DAILY_XP_GOAL} XP`}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={t("home.dailyGoal")}
          aria-valuemin={0}
          aria-valuemax={DAILY_XP_GOAL}
          aria-valuenow={today}
          className="h-3 overflow-hidden rounded-full bg-track"
        >
          <div className="h-full rounded-full bg-success" style={{ width: `${pct * 100}%` }} />
        </div>
      </div>
    </Card>
  );
}

function Stat({ label, icon, value }: { label: string; icon: ReactNode; value: number }) {
  return (
    <div className="flex flex-col-reverse items-center gap-0.5 rounded-[14px] bg-muted/60 px-2 py-1.5 md:rounded-[16px] md:py-2.5">
      <dt className="text-xs font-bold text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-1.5 font-heading text-lg font-semibold tabular-nums md:text-xl [&_svg]:size-[18px] [&_svg]:shrink-0">
        <span aria-hidden className="contents">
          {icon}
        </span>
        {value}
      </dd>
    </div>
  );
}
