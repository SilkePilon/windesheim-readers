import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, ClipboardCheck, FileText, Headphones, Layers, type LucideIcon } from "lucide-react";
import { formatKmDay, kmCountdown } from "@/lib/km";
import { prefersReducedMotion } from "@/lib/motion";
import type { KmReader, KmView } from "@/lib/types";
import { cn } from "@/lib/utils";

export const KM_TABS = ["oefentoets", "kaarten", "samenvatting", "luisteren"] as const;
export type KmTab = (typeof KM_TABS)[number];

const TAB_ICON: Record<KmTab, LucideIcon> = {
  oefentoets: ClipboardCheck,
  kaarten: Layers,
  samenvatting: FileText,
  luisteren: Headphones,
};

/** KM name, date, countdown and the expected distribution ("IN 40 · GI 20 · SO 20 · OP 20"). */
export function KmHeader({ km, readers }: { km: NonNullable<KmView["km"]>; readers: KmReader[] }) {
  const { t, i18n } = useTranslation();
  const cd = kmCountdown(km.daysTo);
  return (
    <header className="flex min-w-0 flex-col gap-2.5">
      <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance md:text-3xl">{km.name}</h1>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-bold">
        <span className="inline-flex items-center gap-1.5 text-foreground">
          <CalendarDays className="size-4 text-primary" aria-hidden />
          <span className="first-letter:uppercase">{formatKmDay(km.date, i18n.language)}</span>
        </span>
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-xs font-extrabold",
            cd.key === "today"
              ? "bg-primary text-primary-foreground"
              : cd.key === "past"
                ? "bg-muted text-muted-foreground"
                : "bg-secondary text-secondary-foreground",
          )}
        >
          {t(`km.countdown.${cd.key}`, { count: cd.count })}
        </span>
        {readers.length > 0 && (
          <span className="text-muted-foreground tabular-nums">
            <span className="sr-only">{t("km.distribution")}: </span>
            {readers.map((r) => `${r.code} ${r.questions}`).join(" · ")}
          </span>
        )}
      </div>
    </header>
  );
}

/**
 * The four KM sections as chunky pills. On narrow phones the row scrolls sideways
 * inside itself (bleeding to the screen edge), never the page.
 */
export function KmTabs({ value, onChange }: { value: KmTab; onChange: (tab: KmTab) => void }) {
  const { t } = useTranslation();
  const select = (i: number) => {
    const next = KM_TABS[(i + KM_TABS.length) % KM_TABS.length]!;
    onChange(next);
    document.getElementById(`km-tab-${next}`)?.focus();
  };
  const strip = useRef<HTMLDivElement>(null);
  // Which edges have more tabs behind them: they fade out as a cue that the row scrolls.
  const [more, setMore] = useState({ start: false, end: false });
  const measure = () => {
    const el = strip.current;
    if (el) setMore({ start: el.scrollLeft > 1, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
  };
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The active tab is always visible, also on a deep link (`?tab=luisteren`) at 360 px.
  useEffect(() => {
    document.getElementById(`km-tab-${value}`)?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [value]);
  const fade = `linear-gradient(to right, ${more.start ? "transparent, #000 28px" : "#000, #000 28px"}, ${more.end ? "#000 calc(100% - 28px), transparent" : "#000 calc(100% - 28px), #000"})`;
  return (
    <div
      ref={strip}
      onScroll={measure}
      style={more.start || more.end ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
      className="-mx-4 scroll-px-8 overflow-x-auto px-4 pt-1 pb-2 [scrollbar-width:none] md:mx-0 md:px-0"
    >
      <div role="tablist" aria-label={t("km.tabs.label")} className="flex w-max gap-2">
        {KM_TABS.map((tab, i) => {
          const on = tab === value;
          const Icon = TAB_ICON[tab];
          return (
            <button
              key={tab}
              id={`km-tab-${tab}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls="km-panel"
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(tab)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  select(i + (e.key === "ArrowRight" ? 1 : -1));
                } else if (e.key === "Home" || e.key === "End") {
                  e.preventDefault();
                  select(e.key === "Home" ? 0 : KM_TABS.length - 1);
                }
              }}
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-[14px] px-3.5 font-heading text-sm font-semibold whitespace-nowrap outline-none",
                "transition-[translate,box-shadow,color,background-color] duration-100 focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-[3px] active:shadow-none motion-reduce:transition-none motion-reduce:active:translate-y-0",
                on
                  ? "bg-primary text-primary-foreground shadow-[0_3px_0_var(--primary-shade)]"
                  : "bg-card text-muted-foreground shadow-[0_3px_0_var(--chunky)] hover:text-foreground",
              )}
            >
              <Icon className="size-4" strokeWidth={2.5} aria-hidden />
              {t(`km.tabs.${tab}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
