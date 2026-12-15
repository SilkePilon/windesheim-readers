import { useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { BADGE_CATEGORIES, BADGES, type BadgeCategory } from "@shared/badges";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { BadgeCell } from "@/components/game/badge-tile";
import type { BadgeStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

// Tailwind's `md`: a drawer below it, a dialog from it up (as the feedback sheet).
const WIDE = "(min-width: 48rem)";
const subscribeWide = (cb: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const isWide = () => window.matchMedia(WIDE).matches;

/** Every badge, grouped by category with a chip filter: a drawer on phones, a dialog on desktop. */
export function AllBadges({
  badges,
  open,
  onOpenChange,
  returnFocus,
}: {
  badges: BadgeStatus[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** The button that opened it: there is no Radix trigger, so focus is sent back by hand. */
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const wide = useSyncExternalStore(subscribeWide, isWide, () => true);
  const [filter, setFilter] = useState<BadgeCategory | "all">("all");
  const earned = badges.filter((b) => b.earnedAt).length;
  const backToOpener = (e: Event) => {
    e.preventDefault();
    returnFocus.current?.focus();
  };
  const title = (
    <>
      {t("profile.allBadges")}{" "}
      <span className="font-sans text-sm font-extrabold text-muted-foreground tabular-nums">{t("profile.badgeCount", { n: earned, total: badges.length })}</span>
    </>
  );
  const body = (
    <>
      <Chips value={filter} onChange={setFilter} />
      <div className="px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        {BADGE_CATEGORIES.filter((c) => filter === "all" || c === filter).map((category) => {
          const list = badges.filter((b) => BADGES[b.id]?.category === category);
          if (!list.length) return null;
          return (
            <BadgeGroup
              key={category}
              title={t(`badgeCategories.${category}`)}
              count={t("profile.badgeCount", { n: list.filter((b) => b.earnedAt).length, total: list.length })}
            >
              {list.map((b) => (
                <BadgeCell key={b.id} badge={b} />
              ))}
            </BadgeGroup>
          );
        })}
      </div>
    </>
  );

  if (wide)
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent onCloseAutoFocus={backToOpener} className="flex max-h-[min(86dvh,760px)] flex-col gap-0 overflow-hidden rounded-[26px] bg-card p-0 ring-0 shadow-[0_6px_0_var(--chunky),0_24px_48px_-16px_rgba(36,26,74,0.35)] sm:max-w-2xl dark:shadow-[0_6px_0_var(--chunky),0_24px_48px_-12px_rgba(0,0,0,0.6)]">
          <DialogHeader className="px-5 pt-5 pb-1 pr-12">
            <DialogTitle className="font-heading text-[22px] leading-tight font-semibold">{title}</DialogTitle>
            <DialogDescription className="sr-only">{t("profile.allBadgesHint")}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{body}</div>
        </DialogContent>
      </Dialog>
    );
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent onCloseAutoFocus={backToOpener} className="max-h-[92dvh] rounded-t-[26px] border-0 bg-card data-[vaul-drawer-direction=bottom]:max-h-[92dvh] data-[vaul-drawer-direction=bottom]:rounded-t-[26px] data-[vaul-drawer-direction=bottom]:border-t-0">
        <DrawerHeader className="px-5 pt-3 pb-1 text-left md:text-left">
          <DrawerTitle className="font-heading text-[22px] leading-tight font-semibold">{title}</DrawerTitle>
          <DrawerDescription className="sr-only">{t("profile.allBadgesHint")}</DrawerDescription>
        </DrawerHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain">{body}</div>
      </DrawerContent>
    </Drawer>
  );
}

function Chips({ value, onChange }: { value: BadgeCategory | "all"; onChange: (v: BadgeCategory | "all") => void }) {
  const { t } = useTranslation();
  const options = [["all", t("profile.allCategories")] as const, ...BADGE_CATEGORIES.map((c) => [c, t(`badgeCategories.${c}`)] as const)];
  return (
    <div role="group" aria-label={t("profile.badgeFilter")} className="sticky top-0 z-10 flex gap-1.5 overflow-x-auto bg-card px-5 pt-2 pb-3">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "min-h-9 shrink-0 rounded-full px-3 text-[13px] font-extrabold whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            value === v ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function BadgeGroup({ title, count, children }: { title: string; count: string; children: ReactNode }) {
  return (
    <section className="mt-3 first:mt-1">
      <h3 className="flex items-baseline justify-between gap-2 text-[13px] font-extrabold text-muted-foreground">
        <span>{title}</span>
        <span className="text-xs tabular-nums">{count}</span>
      </h3>
      <div className="mt-2 grid grid-cols-4 gap-x-2.5 gap-y-3 sm:grid-cols-6">{children}</div>
    </section>
  );
}
