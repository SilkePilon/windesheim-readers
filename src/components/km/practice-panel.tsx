import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Link2, Play, RefreshCw, RotateCcw, Target, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/game/segmented";
import { readKmMode, saveKmMode, sumCells, type KmMode } from "@/lib/km";
import type { KmPracticeBody, KmView } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * The right-hand column of the Oefentoets tab (layout A): Proef-KM, one button per
 * reader, Zwakke punten, Foute vragen opnieuw, Koppel DPD (while the import is switched on),
 * the practice/test mode toggle and the stats line. Each practice button calls `onStart`
 * with the round's request body; Koppel DPD calls `onLinkDpd`.
 */
export function PracticePanel({
  view,
  onStart,
  onLinkDpd,
  className,
}: {
  view: KmView;
  onStart: (body: KmPracticeBody) => void;
  onLinkDpd: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<KmMode>(readKmMode);
  const pickMode = (m: KmMode) => {
    setMode(m);
    saveKmMode(m);
  };

  const perReader = view.readers.map((r) => ({
    ...r,
    count: sumCells(view.cells.filter((c) => c.readerId === r.readerId)).total,
  }));
  // A reader with fewer KM questions than its share puts all of them in the Proef-KM.
  const proef = perReader.reduce((n, r) => n + Math.min(r.questions, r.count), 0);
  const weakCount = view.weak.cells.reduce((n, c) => n + c.count, 0);

  return (
    <section aria-label={t("km.practice.heading")} className={cn("flex min-w-0 flex-col gap-3", className)}>
      <Action
        primary
        icon={Play}
        title={t("km.practice.proef")}
        hint={t("km.practice.proefHint", { count: proef })}
        disabled={proef === 0}
        onClick={() => onStart({ kind: "proef" })}
      />

      {perReader.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {perReader.map((r) => (
            <Action
              key={r.readerId}
              title={<span lang="nl">{r.subject}</span>}
              hint={t("km.practice.questions", { count: r.count })}
              disabled={r.count === 0}
              onClick={() => onStart({ kind: "reader", readerId: r.readerId })}
              compact
            />
          ))}
        </div>
      )}

      <Action
        icon={Target}
        title={t("km.practice.weak")}
        hint={
          view.weak.cells.length
            ? t("km.practice.weakHint", { cells: view.weak.cells.map((c) => c.label).join(", "), count: weakCount })
            : t("km.practice.weakNone")
        }
        note={view.weak.source === "dpd" && view.weak.cells.length ? t("km.dpd.weakSource") : undefined}
        disabled={view.weak.cells.length === 0}
        onClick={() => onStart({ kind: "weak" })}
      />
      <Action
        icon={RotateCcw}
        title={t("km.practice.wrong")}
        hint={view.wrong ? t("km.practice.wrongHint", { count: view.wrong }) : t("km.practice.wrongNone")}
        disabled={view.wrong === 0}
        onClick={() => onStart({ kind: "wrong" })}
      />
      {view.dpdImport && (
        <Action
          icon={view.dpd ? RefreshCw : Link2}
          title={t(view.dpd ? "km.dpd.refetch" : "km.dpd.link")}
          hint={t(view.dpd ? "km.dpd.refetchHint" : "km.dpd.linkHint")}
          onClick={onLinkDpd}
        />
      )}

      <div className="mt-1 flex flex-col gap-2">
        <span aria-hidden className="px-1 text-xs font-extrabold tracking-wide text-muted-foreground uppercase">
          {t("km.practice.mode")}
        </span>
        <Segmented
          label={t("km.practice.mode")}
          value={mode}
          onChange={pickMode}
          options={[
            { value: "practice", label: t("km.practice.modePractice") },
            { value: "test", label: t("km.practice.modeTest") },
          ]}
        />
        <p className="px-1 text-xs font-semibold text-muted-foreground">
          {t(mode === "test" ? "km.practice.modeTestHint" : "km.practice.modePracticeHint")}
        </p>
      </div>

      <p className="mt-1 px-1 text-sm font-bold text-muted-foreground tabular-nums">
        {t("km.practice.stats", { practised: view.practised, total: view.totalQuestions, correct: view.lastCorrect })}
      </p>
    </section>
  );
}

/** A chunky practice button: optional icon tile, a title and a hint line. */
function Action({
  icon: Icon,
  title,
  hint,
  note,
  onClick,
  disabled,
  primary,
  compact,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  hint: string;
  /** A second, smaller line under the hint. */
  note?: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  compact?: boolean;
}) {
  return (
    <Button
      variant={primary ? "chunky" : "chunky-surface"}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "h-auto w-full justify-start gap-3 rounded-[18px] text-left whitespace-normal",
        primary ? "px-4 py-4 [--press:5px]" : compact ? "@container px-3.5 py-3" : "px-4 py-3",
      )}
    >
      {Icon && (
        <span
          className={cn(
            "grid shrink-0 place-items-center rounded-[12px]",
            primary ? "size-11 bg-primary-foreground/15" : "size-10 bg-secondary text-primary",
          )}
        >
          <Icon className={cn("size-5", primary && "fill-current")} strokeWidth={2.5} aria-hidden />
        </span>
      )}
      {/* Reader buttons: name and count side by side when the button is wide (one column), stacked in the two-column grid. */}
      <span
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-0.5",
          compact && "@min-[15rem]:flex-row @min-[15rem]:items-baseline @min-[15rem]:justify-between @min-[15rem]:gap-3",
        )}
      >
        <span
          className={cn(
            "leading-tight font-semibold break-words hyphens-auto",
            primary ? "text-lg" : compact ? "text-[15px]" : "text-base",
          )}
        >
          {title}
        </span>
        <span
          className={cn(
            "font-sans text-xs leading-snug font-bold",
            primary ? "text-primary-foreground/85" : "text-muted-foreground",
            compact && "shrink-0 tabular-nums",
          )}
        >
          {hint}
        </span>
        {note && <span className="font-sans text-[11px] leading-snug font-bold text-primary">{note}</span>}
      </span>
      {!compact && <ChevronRight className={cn("size-5 shrink-0", !primary && "text-muted-foreground")} strokeWidth={2.5} aria-hidden />}
    </Button>
  );
}
