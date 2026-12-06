import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Check } from "lucide-react";
import { DONE_MASTERY } from "@shared/path";
import type { ReaderWithLessons } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Every reader as a card, always visible at the top of home: a swipeable row on phones,
 * a grid on wider screens. The selected one is outlined and checked.
 */
export function ReaderSwitcher({
  readers,
  value,
  onChange,
}: {
  readers: ReaderWithLessons[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation();
  const rowRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);

  // Phones: bring the selected card into the scroll row without moving the page.
  useEffect(() => {
    const row = rowRef.current;
    const el = selectedRef.current;
    if (!row || !el || row.scrollWidth <= row.clientWidth) return;
    const left = el.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + el.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left - 16;
  }, [value]);

  return (
    <section aria-labelledby="home-readers" className="flex flex-col gap-2.5">
      <h2 id="home-readers" className="px-1 font-heading text-base font-semibold text-muted-foreground">
        {t("home.yourReaders")}
      </h2>
      <div
        ref={rowRef}
        role="group"
        aria-label={t("home.readers")}
        className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pt-0.5 pb-2 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {readers.map((r) => {
          const on = r.id === value;
          const done = r.lessons.filter((l) => l.mastery >= DONE_MASTERY).length;
          const total = r.lessons.length;
          return (
            <button
              key={r.id}
              ref={on ? selectedRef : undefined}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(r.id)}
              className={cn(
                "flex w-[15.5rem] shrink-0 snap-start items-start gap-3 rounded-[20px] bg-card p-3.5 text-left text-card-foreground outline-none md:w-auto",
                "transition-[translate,box-shadow] duration-100 focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-[3px] motion-reduce:transition-none motion-reduce:active:translate-y-0",
                on
                  ? "shadow-[0_3px_0_var(--primary-shade),inset_0_0_0_3px_var(--primary)] active:shadow-[inset_0_0_0_3px_var(--primary)]"
                  : "shadow-[0_3px_0_var(--chunky)] hover:shadow-[0_3px_0_var(--chunky),inset_0_0_0_2px_color-mix(in_oklab,var(--primary)_35%,transparent)] active:shadow-none",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-10 shrink-0 place-items-center rounded-[12px]",
                  on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                {on ? <Check className="size-5" strokeWidth={3} /> : <BookOpen className="size-5" strokeWidth={2.25} />}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="line-clamp-2 font-heading text-[15px] leading-snug font-semibold">{r.title}</span>
                {r.course && <span className="truncate text-xs font-bold text-muted-foreground">{r.course}</span>}
                <span className="mt-1 flex items-center gap-2">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-track">
                    <span className="block h-full rounded-full bg-success" style={{ width: `${(done / total) * 100}%` }} />
                  </span>
                  <span className="shrink-0 text-xs font-bold text-muted-foreground tabular-nums">
                    {t("home.readerProgress", { done, total })}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
