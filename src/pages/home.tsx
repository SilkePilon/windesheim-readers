import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { BookOpen, ChevronRight, Upload } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageSpinner } from "@/components/page";
import { QuestCard } from "@/components/game/quest-card";
import { InstallNudge } from "@/components/install-drawer";
import { ContinueCard } from "@/components/home/continue-card";
import { LessonList } from "@/components/home/lesson-list";
import { ReaderSwitcher } from "@/components/home/reader-switcher";
import { StatsCard } from "@/components/home/stats-card";
import { useLeaderboard, useMe, useReaderLearn, useReaders } from "@/lib/queries";
import { ReaderHomeCard, ReaderHomeCardSkeleton } from "@/components/reader-learn/home-card";
import type { LeaderboardEntry } from "@/lib/types";
import { pathNodes } from "@shared/path";
import { storageGet, storageSet } from "@/lib/storage";
import { cn } from "@/lib/utils";

const READER_KEY = "wr.home.reader";

/**
 * Home: the selected reader's next lesson, "learn the whole reader" and every lesson by
 * week, with stats, quests and the week board beside it on desktop (below on phones).
 */
export default function HomePage() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const { data: readers, isLoading } = useReaders();
  const [picked, setPicked] = useState(() => storageGet(READER_KEY));
  if (!me || isLoading) return <PageSpinner />;

  const withLessons = (readers ?? []).filter((r) => r.lessons.length > 0);
  const reader =
    withLessons.find((r) => r.id === picked) ?? withLessons.find((r) => r.lastStudiedLessonId) ?? withLessons[0];
  const pick = (id: string) => {
    storageSet(READER_KEY, id);
    setPicked(id);
  };
  const groups = reader ? pathNodes(reader.lessons, reader.lastStudiedLessonId) : [];
  const current = groups.flatMap((g) => g.nodes).find((n) => n.state === "current");

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-5 pb-4 md:px-8 md:py-8">
      {reader && withLessons.length > 1 ? (
        // Several readers: the cards are the header, so switching is the first thing you see.
        <header className="mb-6 flex min-w-0 flex-col gap-4 md:mb-8">
          <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-3xl">
            {t("home.hello", { name: me.user.displayName })}
          </h1>
          <ReaderSwitcher readers={withLessons} value={reader.id} onChange={pick} />
        </header>
      ) : (
        <header className="mb-5 flex min-w-0 flex-col gap-0.5 md:mb-7">
          <p className="text-sm font-bold text-muted-foreground">{t("home.hello", { name: me.user.displayName })}</p>
          <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance md:text-3xl">
            {reader?.title ?? t("app.name")}
          </h1>
          {reader?.course && <p className="text-sm font-semibold text-muted-foreground">{reader.course}</p>}
        </header>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] lg:gap-x-8 lg:gap-y-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <StatsCard stats={me.stats} className="lg:col-start-2 lg:row-start-1" />

        <div className="flex min-w-0 flex-col gap-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {!reader ? (
            <Card className="items-center gap-3 px-6 py-10 text-center">
              <div className="grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
                {me.user.role === "admin" ? <Upload className="size-7" /> : <BookOpen className="size-7" />}
              </div>
              <h2 className="font-heading text-lg font-semibold text-balance">{t("home.noReaders")}</h2>
              {me.user.role === "admin" && (
                <Link to="/admin" className="text-sm font-bold text-primary underline-offset-4 hover:underline">
                  {t("home.noReadersAdmin")}
                </Link>
              )}
            </Card>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2 md:gap-5">
                <ContinueCard node={current} />
                <ReaderLearnCard readerId={reader.id} />
              </div>
              <LessonList groups={groups} />
            </>
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-5 lg:col-start-2 lg:row-start-2">
          <QuestCard quests={me.quests} />
          <WeekBoard />
        </aside>
      </div>
      <InstallNudge />
    </div>
  );
}

/** "De hele reader leren" for the selected reader: a same-size skeleton while loading, nothing on an error. */
function ReaderLearnCard({ readerId }: { readerId: string }) {
  const { data, isPending } = useReaderLearn(readerId);
  if (!data && !isPending) return null;
  return data ? <ReaderHomeCard data={data} className="h-full" /> : <ReaderHomeCardSkeleton />;
}

function WeekBoard({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { data } = useLeaderboard("week");
  if (!data) return null;
  const top = data.top.slice(0, 3);
  // Your own row: from the board, or a 0 XP row when you haven't earned XP this week.
  const meRow: LeaderboardEntry | null = top.some((e) => e.me)
    ? null
    : (data.me ?? { rank: 0, name: "", xp: 0, streak: 0, level: 1, me: true });
  return (
    <Card className={cn("gap-1 px-4", className)}>
      <Link
        to="/leaderboard"
        aria-label={t("home.toLeaderboard")}
        className="mb-1 flex items-center justify-between font-heading text-base font-semibold hover:text-primary"
      >
        <h2>{t("home.weekBoard")}</h2>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
      {top.length === 0 && <p className="text-sm text-muted-foreground">{t("leaderboard.empty")}</p>}
      {top.map((e) => (
        <BoardRow key={e.rank} e={e} />
      ))}
      {meRow && (
        <>
          {(meRow.rank === 0 || meRow.rank > 4) && top.length > 0 && (
            <div className="text-center text-xs leading-none text-muted-foreground" aria-hidden>
              ⋮
            </div>
          )}
          <BoardRow e={meRow} />
        </>
      )}
    </Card>
  );
}

function BoardRow({ e }: { e: LeaderboardEntry }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "-mx-2 flex items-center gap-2 rounded-[10px] px-2 py-1.5 text-sm font-bold",
        e.me && "bg-secondary ring-2 ring-primary ring-inset",
      )}
    >
      <span className="w-6 font-heading text-muted-foreground tabular-nums">{e.rank ? `${e.rank}.` : "–"}</span>
      <span className="min-w-0 flex-1 leading-tight break-words hyphens-auto">{e.me ? t("home.you") : e.name}</span>
      <span className="font-heading tabular-nums">{e.xp}</span>
    </div>
  );
}
