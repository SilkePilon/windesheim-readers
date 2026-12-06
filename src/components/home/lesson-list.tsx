import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { BookOpen, Check, Play } from "lucide-react";
import type { PathGroup, PathNode } from "@shared/path";
import { LevelBar } from "@/components/game/level-bar";
import { cn } from "@/lib/utils";

/** Every lesson of the reader, grouped by week: a grid of tiles that widens with the screen. */
export function LessonList({ groups }: { groups: PathGroup[] }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-7">
      {groups.map((g) => {
        const done = g.nodes.filter((n) => n.state === "done").length;
        return (
          <section key={g.week} aria-labelledby={`week-${g.week}`}>
            <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
              <h2 id={`week-${g.week}`} className="font-heading text-lg font-semibold">
                {t("common.week", { n: g.week })}
              </h2>
              <span className="text-sm font-bold text-muted-foreground tabular-nums">
                {t("home.weekDone", { done, total: g.nodes.length })}
              </span>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {g.nodes.map((n) => (
                <li key={n.id} className="min-w-0">
                  <LessonTile node={n} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

const BADGE: Record<PathNode["state"], string> = {
  done: "bg-success text-success-foreground",
  current: "bg-primary text-primary-foreground shadow-[0_3px_0_var(--primary-shade)]",
  started: "bg-secondary text-primary",
  new: "bg-muted text-muted-foreground",
};

function LessonTile({ node: n }: { node: PathNode }) {
  const { t } = useTranslation();
  const current = n.state === "current";
  const state = current ? (n.mastery > 0 ? "started" : "new") : n.state;
  return (
    <Link
      to={`/lesson/${n.id}`}
      aria-label={t("home.lessonAria", { code: n.code, title: n.title, state: t(`home.lessonState.${state}`) })}
      aria-current={current ? "step" : undefined}
      className={cn(
        "flex h-full items-center gap-3 rounded-[18px] bg-card p-3 pr-4 text-card-foreground shadow-[0_3px_0_var(--chunky)] outline-none",
        "transition-[translate,box-shadow,color] duration-100 hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50",
        "active:translate-y-[3px] active:shadow-none motion-reduce:transition-none motion-reduce:active:translate-y-0",
        current && "ring-2 ring-primary",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid size-11 shrink-0 place-items-center rounded-[14px]",
          BADGE[n.state],
        )}
      >
        {n.state === "done" ? (
          <Check className="size-5" strokeWidth={3} />
        ) : current ? (
          <Play className="ml-0.5 size-[18px] fill-current" />
        ) : (
          <BookOpen className="size-5" strokeWidth={2.25} />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex min-w-0 flex-col">
          <span className="text-xs font-extrabold text-muted-foreground tabular-nums">{n.code}</span>
          <span className="line-clamp-2 font-heading text-[15px] leading-snug font-semibold">{n.title}</span>
        </span>
        <LevelBar size="sm" level={n.level} tone={n.state === "done" ? "success" : "primary"} />
      </span>
    </Link>
  );
}
