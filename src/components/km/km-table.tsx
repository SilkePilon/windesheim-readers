import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ACTIVITIES, ACTIVITY_NAME, ACTIVITY_SHORT, BAND_COLOR, kmBand, type Activity, type KmCell, type KmReader } from "@shared/km";
import { sumCells } from "@/lib/km";
import { cn } from "@/lib/utils";

/** Dark cell text on every band fill, in both themes (DPD's look). */
const CELL_INK = "#0e1c28";

type Counts = Pick<KmCell, "total" | "answered" | "correct">;

/**
 * The KM table: readers × the five HBO-i activities + Totaal, coloured like DPD/Ans by
 * `correct / answered`. Each practised cell reads "correct (answered)", an unpractised
 * one "N vr.", a cell without questions "–". With `onCell` the activity cells are
 * buttons that start that cell's round; without it (round results) nothing is tappable.
 * Short labels below `sm` (always with `compact`); the table scrolls inside its own box.
 */
export function KmTable({
  readers,
  cells,
  onCell,
  compact,
  className,
}: {
  readers: KmReader[];
  cells: KmCell[];
  onCell?: (readerId: string, activity: Activity) => void;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const byKey = new Map(cells.map((c) => [`${c.readerId}|${c.activity}`, c]));
  const label = (full: string, short: string) => (
    <>
      <span aria-hidden className={compact ? undefined : "sm:hidden"}>
        {short}
      </span>
      <span className={compact ? "sr-only" : "max-sm:sr-only"}>{full}</span>
    </>
  );

  return (
    <div className={cn("-mx-1 overflow-x-auto px-1", className)}>
      <table
        className={cn(
          "w-full border-separate font-heading tabular-nums",
          compact ? "border-spacing-[3px]" : "border-spacing-[3px] sm:border-spacing-1",
        )}
      >
        <thead>
          <tr>
            <th scope="col" className="px-1 pb-1 text-left align-bottom text-xs font-semibold text-muted-foreground sm:px-1.5">
              {t("km.table.subject")}
            </th>
            {ACTIVITIES.map((a) => (
              <th
                key={a}
                scope="col"
                className={cn(
                  "px-1 pb-1 text-left align-bottom text-xs leading-tight font-semibold",
                  !compact && "sm:w-[13%] sm:px-1.5 sm:text-[13px]",
                )}
              >
                {label(ACTIVITY_NAME[a], ACTIVITY_SHORT[a])}
              </th>
            ))}
            <th
              scope="col"
              className={cn("px-1 pb-1 text-left align-bottom text-xs leading-tight font-semibold", !compact && "sm:w-[13%] sm:px-1.5 sm:text-[13px]")}
            >
              {label(t("km.table.total"), t("km.table.totalShort"))}
            </th>
          </tr>
        </thead>
        <tbody>
          {readers.map((r) => {
            // Totaal counts every KM question of the reader, untagged ones included.
            const tot = sumCells(cells.filter((c) => c.readerId === r.readerId));
            return (
              <tr key={r.readerId}>
                <th
                  scope="row"
                  className={cn(
                    "py-0 pr-1.5 pl-1 text-left text-[13px] leading-tight font-semibold",
                    !compact && "sm:pr-3 sm:pl-1.5 sm:text-sm",
                  )}
                >
                  {label(r.subject, r.code)}
                </th>
                {ACTIVITIES.map((a) => {
                  const c = byKey.get(`${r.readerId}|${a}`) ?? { total: 0, answered: 0, correct: 0 };
                  const aria = t("km.table.cellLabel", {
                    subject: r.subject,
                    activity: ACTIVITY_NAME[a],
                    correct: c.correct,
                    answered: c.answered,
                    total: c.total,
                  });
                  return (
                    <Cell key={a} readerId={r.readerId} column={a} counts={c} compact={compact}>
                      {onCell && c.total > 0 ? (
                        <button
                          type="button"
                          aria-label={aria}
                          title={aria}
                          onClick={() => onCell(r.readerId, a)}
                          className={cn(
                            cellInner(compact),
                            "cursor-pointer outline-none hover:shadow-[inset_0_0_0_2px_rgb(14_28_40/0.4)] focus-visible:ring-3 focus-visible:ring-ring/60 dark:hover:shadow-[inset_0_0_0_2px_rgb(255_255_255/0.5)]",
                          )}
                        >
                          <Value counts={c} compact={compact} />
                        </button>
                      ) : (
                        <span className={cellInner(compact)} title={c.total > 0 ? aria : undefined}>
                          <Value counts={c} compact={compact} />
                        </span>
                      )}
                    </Cell>
                  );
                })}
                <Cell readerId={r.readerId} column="total" counts={tot} compact={compact} total>
                  <span className={cellInner(compact)}>
                    <Value counts={tot} compact={compact} />
                  </span>
                </Cell>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Cell({
  readerId,
  column,
  counts,
  compact,
  total,
  children,
}: {
  readerId: string;
  column: Activity | "total";
  counts: Counts;
  compact?: boolean;
  total?: boolean;
  children: ReactNode;
}) {
  const band = kmBand(counts.correct, counts.answered);
  const coloured = band !== "none";
  return (
    <td
      data-reader={readerId}
      data-activity={column}
      style={coloured ? { background: BAND_COLOR[band], color: CELL_INK } : undefined}
      className={cn(
        "h-11 min-w-10 rounded-[10px] p-0",
        !compact && "sm:h-12 sm:min-w-16 sm:rounded-[12px]",
        counts.total === 0 ? "text-muted-foreground" : !coloured && "bg-track text-foreground",
        total && counts.total > 0 && "shadow-[inset_0_0_0_2px_rgb(0_0_0/0.12)]",
        total && counts.total > 0 && !coloured && "dark:shadow-[inset_0_0_0_2px_rgb(255_255_255/0.1)]",
      )}
    >
      {children}
    </td>
  );
}

const cellInner = (compact?: boolean) =>
  cn("flex size-full min-h-11 items-center rounded-[inherit] px-1.5 text-left", !compact && "sm:min-h-12 sm:px-2.5");

/** "3 (5)", "14 vr." or "–". */
function Value({ counts, compact }: { counts: Counts; compact?: boolean }) {
  const { t } = useTranslation();
  if (counts.total === 0) return <span className="w-full text-center text-sm">–</span>;
  if (counts.answered === 0)
    return <span className={cn("font-sans text-[11px] font-bold whitespace-nowrap", !compact && "sm:text-xs")}>{t("km.table.questions", { n: counts.total })}</span>;
  return (
    <span className={cn("flex flex-col leading-none", !compact && "sm:flex-row sm:items-baseline sm:gap-1")}>
      <span className={cn("text-[15px] font-semibold", !compact && "sm:text-base")}>{counts.correct}</span>
      <small className={cn("text-[11px] font-semibold", !compact && "sm:text-xs")}>({counts.answered})</small>
    </span>
  );
}

const LEGEND = ["low", "mid", "good", "great", "top"] as const;

/**
 * The five DPD bands plus "not practised" (left out with `practice={false}`: DPD's table has none)
 * and, with `missed`, DPD's grey "not taken", under the table.
 */
export function KmLegend({ className, practice = true, missed = false }: { className?: string; practice?: boolean; missed?: boolean }) {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("km.legend.label")} className={cn("flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs font-bold text-muted-foreground", className)}>
      {LEGEND.map((b) => (
        <li key={b} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-[4px]" style={{ background: BAND_COLOR[b] }} />
          {t(`km.legend.${b}`)}
        </li>
      ))}
      {practice && (
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-[4px] bg-track" />
          {t("km.legend.none")}
        </li>
      )}
      {missed && (
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-[4px] bg-track" />
          {t("km.legend.missed")}
        </li>
      )}
    </ul>
  );
}
