import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { GOLD_BUTTON, StageLogo } from "@/pages/battle/stage";
import { useActivityCopy } from "./copy";
import { fetchLessons, type ActivityIdentity, type ActivityReader } from "./discord";

const COUNTS = [5, 10, 15, 20];

const chip = (on: boolean) =>
  cn(
    "rounded-full px-4 py-2 text-sm font-bold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    on ? "bg-primary text-primary-foreground shadow-[0_4px_0_var(--primary-shade)]" : "bg-white/10 text-white/85 hover:bg-white/15",
  );

/** Pick a reader, weeks and question count, then create the instance's battle. */
export function ActivitySetup({ id, onCreate }: { id: ActivityIdentity; onCreate: (lessonIds: string[], count: number, hostPlays: boolean) => void }) {
  const c = useActivityCopy();
  const [readers, setReaders] = useState<ActivityReader[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [readerId, setReaderId] = useState<string | null>(null);
  const [weeks, setWeeks] = useState<number[]>([]);
  const [count, setCount] = useState(10);
  const [hostPlays, setHostPlays] = useState(true);

  useEffect(() => {
    fetchLessons(id)
      .then((r) => {
        setReaders(r);
        if (r.length === 1) setReaderId(r[0]!.id);
      })
      .catch(() => setFailed(true));
  }, [id]);

  const reader = readers?.find((r) => r.id === readerId) ?? null;
  const allWeeks = useMemo(() => [...new Set(reader?.lessons.map((l) => l.week) ?? [])].sort((a, b) => a - b), [reader]);
  const lessonIds = reader ? reader.lessons.filter((l) => !weeks.length || weeks.includes(l.week)).map((l) => l.id) : [];

  if (failed) return <p className="py-16 text-center text-white/70">{c.failed}</p>;
  if (!readers)
    return (
      <div className="flex flex-1 items-center justify-center py-16">
        <Spinner className="size-7" />
      </div>
    );
  if (!readers.length) return <p className="py-16 text-center text-white/70">{c.noReaders}</p>;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 pt-2 pb-6">
      <div className="flex items-center gap-3">
        <StageLogo />
        <div>
          <h1 className="font-heading text-2xl leading-tight font-bold">{c.setupTitle}</h1>
          <p className="text-sm text-white/70">{c.setupIntro}</p>
        </div>
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-extrabold tracking-wider text-white/60 uppercase">{c.reader}</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {readers.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setReaderId(r.id);
                setWeeks([]);
              }}
              className={cn(
                "flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left font-heading font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                r.id === readerId ? "bg-white text-[#241a4a] shadow-[0_5px_0_var(--gold)]" : "bg-white/10 text-white hover:bg-white/15",
              )}
            >
              <span className="min-w-0 truncate">{r.title}</span>
              {r.id === readerId && <Check className="size-5 shrink-0" strokeWidth={3} />}
            </button>
          ))}
        </div>
      </section>

      {reader && allWeeks.length > 1 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-extrabold tracking-wider text-white/60 uppercase">{c.weeks}</h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={chip(!weeks.length)} onClick={() => setWeeks([])}>
              {c.allWeeks}
            </button>
            {allWeeks.map((w) => (
              <button key={w} type="button" className={chip(weeks.includes(w))} onClick={() => setWeeks((cur) => (cur.includes(w) ? cur.filter((x) => x !== w) : [...cur, w]))}>
                {c.week(w)}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-extrabold tracking-wider text-white/60 uppercase">{c.questions}</h2>
        <div className="flex flex-wrap gap-2">
          {COUNTS.map((n) => (
            <button key={n} type="button" className={chip(count === n)} onClick={() => setCount(n)}>
              {n}
            </button>
          ))}
        </div>
      </section>

      <label className="flex items-center gap-3 text-sm font-bold">
        <input type="checkbox" checked={hostPlays} onChange={(e) => setHostPlays(e.target.checked)} className="size-5 accent-[var(--primary)]" />
        {c.hostPlays}
      </label>

      <div className="mt-auto">
        <Button variant="chunky" size="lg" disabled={!lessonIds.length} className={cn("w-full", GOLD_BUTTON)} onClick={() => onCreate(lessonIds, count, hostPlays)}>
          {c.create}
        </Button>
      </div>
    </div>
  );
}
