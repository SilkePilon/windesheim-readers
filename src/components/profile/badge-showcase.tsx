import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { BADGES } from "@shared/badges";
import { Card } from "@/components/ui/card";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { BadgeDetailsPopover, BadgeIconTile, ProgressBar } from "@/components/game/badge-tile";
import { AllBadges } from "@/components/profile/all-badges";
import { nearlyThere, recentBadges } from "@/lib/badge-showcase";
import { useBadges } from "@/lib/queries";
import type { BadgeStatus } from "@/lib/types";

/** "3 dagen geleden", "2 weken geleden", ... in the UI language. */
function ago(iso: string, lng: string) {
  const rtf = new Intl.RelativeTimeFormat(lng, { numeric: "auto" });
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 864e5));
  if (days < 7) return rtf.format(-days, "day");
  if (days < 30) return rtf.format(-Math.floor(days / 7), "week");
  if (days < 365) return rtf.format(-Math.floor(days / 30), "month");
  return rtf.format(-Math.floor(days / 365), "year");
}

const SUBHEAD = "mt-1 mb-2.5 text-[13px] font-extrabold text-muted-foreground";

/** The profile's badge card: the newest earned badges, the ones closest to done, and "Alle badges". */
export function BadgeShowcase() {
  const { t } = useTranslation();
  const { data: badges } = useBadges();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const recent = badges ? recentBadges(badges) : [];
  const near = badges ? nearlyThere(badges) : [];
  const earned = badges?.filter((b) => b.earnedAt).length ?? 0;
  return (
    <Card className="gap-0 px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="badges-title" className="font-heading text-base font-semibold">
          {t("profile.badges")}{" "}
          {badges && <span className="font-sans text-[13px] font-extrabold text-muted-foreground tabular-nums">{t("profile.badgeCount", { n: earned, total: badges.length })}</span>}
        </h2>
        <button
          ref={opener}
          type="button"
          disabled={!badges}
          onClick={() => setOpen(true)}
          className="-mr-1 inline-flex min-h-9 items-center gap-0.5 rounded-[10px] px-1 text-[13px] font-extrabold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        >
          {t("profile.allBadges")}
          <ChevronRight className="size-4" />
        </button>
      </div>

      <h3 className={SUBHEAD}>{t("profile.recentlyEarned")}</h3>
      {!badges ? (
        <RowsSkeleton n={4} />
      ) : recent.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-[18px] gap-y-1">
          {recent.map((b) => (
            <li key={b.id}>
              <RecentRow badge={b} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm font-semibold text-muted-foreground">{t("profile.noBadgesYet")}</p>
      )}

      {badges && near.length > 0 && (
        <>
          <h3 className={`${SUBHEAD} mt-5`}>{t("profile.almostThere")}</h3>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-[18px] gap-y-1">
            {near.map((b) => (
              <li key={b.id}>
                <NearRow badge={b} />
              </li>
            ))}
          </ul>
        </>
      )}

      {badges && <AllBadges badges={badges} open={open} onOpenChange={setOpen} returnFocus={opener} />}
    </Card>
  );
}

const ROW =
  "flex w-full min-w-0 items-center gap-3 rounded-[14px] py-1.5 text-left outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50";
const MEDAL = "size-[46px] shrink-0 rounded-[14px] p-[2.5px] [&>span]:rounded-[11.5px]";

function RecentRow({ badge }: { badge: BadgeStatus }) {
  const { t, i18n } = useTranslation();
  const name = t(`badges.${badge.id}.name`);
  return (
    <Popover>
      <PopoverTrigger className={ROW}>
        <BadgeIconTile id={badge.id} earned className={MEDAL} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-extrabold">{name}</span>
          <span className="block truncate text-xs font-bold text-muted-foreground">
            {t(`badgeCategories.${BADGES[badge.id].category}`)} · {ago(badge.earnedAt!, i18n.language)}
          </span>
        </span>
      </PopoverTrigger>
      <BadgeDetailsPopover badge={badge} />
    </Popover>
  );
}

function NearRow({ badge }: { badge: BadgeStatus }) {
  const { t, i18n } = useTranslation();
  const { value, target } = badge.progress!;
  const num = (n: number) => n.toLocaleString(i18n.language);
  return (
    <Popover>
      <PopoverTrigger className={ROW}>
        <BadgeIconTile id={badge.id} earned={false} className={MEDAL} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-extrabold">{t(`badges.${badge.id}.name`)}</span>
          <span className="mt-0.5 mb-1 flex justify-between gap-2 text-xs font-bold text-muted-foreground">
            <span className="truncate">{t(`badgeCategories.${BADGES[badge.id].category}`)}</span>
            <span className="shrink-0 tabular-nums">{t("profile.badgeProgress", { value: num(value), target: num(target) })}</span>
          </span>
          <ProgressBar value={value} target={target} />
        </span>
      </PopoverTrigger>
      <BadgeDetailsPopover badge={badge} />
    </Popover>
  );
}

function RowsSkeleton({ n }: { n: number }) {
  return (
    <div aria-hidden className="grid animate-pulse grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-[18px] gap-y-1 motion-reduce:animate-none">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-1.5">
          <div className="size-[46px] shrink-0 rounded-[14px] bg-track" />
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="h-3.5 w-28 rounded-md bg-track" />
            <div className="h-3 w-20 rounded-md bg-track" />
          </div>
        </div>
      ))}
    </div>
  );
}
