import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { ACTIVITIES, ACTIVITY_NAME, ACTIVITY_SHORT, BAND_COLOR, kmBand, subjectCode, type DpdKm } from "@shared/km";
import { cn } from "@/lib/utils";

/** Dark cell text on every band fill, in both themes (DPD's look). */
const CELL_INK = "#0e1c28";

type Cells = DpdKm["totals"];

/**
 * The student's real Kennismetingen from DPD, laid out like DPD: one row per Kennismeting
 * with its activity totals, each opening into its subject rows ("↳ Software"), `–` where DPD
 * shows "--". Subject cells are lighter (a tint with a band-coloured edge) so they read as
 * part of the row above. A Kennismeting DPD greyed out (not taken) is grey here too.
 * Only the newest Kennismeting the student took starts open. Short labels below `sm`.
 */
export function DpdTable({ kms, className }: { kms: DpdKm[]; className?: string }) {
  const { t } = useTranslation();
  const taken = kms.filter((k) => !k.missed);
  const newest = (taken.length ? taken : kms).reduce((n, k) => Math.max(n, k.km), -Infinity);
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set([newest]));
  const toggle = (km: number) => setOpen((prev) => toggleKm(prev, km));
  const label = (full: string, short: string) => (
    <>
      <span aria-hidden className="sm:hidden">
        {short}
      </span>
      <span className="max-sm:sr-only">{full}</span>
    </>
  );

  return (
    <div className={cn("-mx-1 overflow-x-auto px-1", className)}>
      <table className="w-full border-separate border-spacing-[3px] font-heading tabular-nums sm:border-spacing-1">
        <thead>
          <tr>
            <th scope="col" className="px-1 pb-1 text-left align-bottom text-xs font-semibold text-muted-foreground sm:px-1.5">
              {t("km.dpd.table.column")}
            </th>
            {ACTIVITIES.map((a) => (
              <th key={a} scope="col" className="px-1 pb-1 text-left align-bottom text-xs leading-tight font-semibold sm:w-[15%] sm:px-1.5 sm:text-[13px]">
                {label(ACTIVITY_NAME[a], ACTIVITY_SHORT[a])}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {kms.flatMap((k) => {
            const isOpen = open.has(k.km);
            const row = t("km.dpd.table.row", { n: k.km });
            return [
              <tr key={k.km} data-row={String(k.km)}>
                <th scope="row" className="py-0 pr-1 text-left text-[13px] leading-tight font-semibold sm:pr-3 sm:text-sm">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggle(k.km)}
                    className="flex min-h-11 w-full items-center gap-1 rounded-[10px] pr-1 text-left outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-12"
                  >
                    <ChevronRight
                      aria-hidden
                      strokeWidth={2.75}
                      className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", isOpen && "rotate-90")}
                    />
                    <span className={cn("flex min-w-0 flex-col", k.missed && "text-muted-foreground")}>
                      {label(row, String(k.km))}
                      {k.missed && <span className="text-[11px] leading-tight font-semibold text-muted-foreground max-sm:sr-only">{t("km.dpd.table.missed")}</span>}
                    </span>
                  </button>
                </th>
                <Values rowKey={String(k.km)} rowLabel={row} cells={k.totals} missed={k.missed} strong />
              </tr>,
              ...(isOpen
                ? k.subjects.map((s) => (
                    <tr key={`${k.km}|${s.subject}`} data-row={`${k.km}|${s.subject}`}>
                      <th scope="row" lang="nl" className="py-0 pr-1 pl-2 text-left text-xs leading-tight font-medium text-muted-foreground sm:pr-3 sm:pl-6 sm:text-[13px]">
                        {label(t("km.dpd.table.subject", { subject: s.subject }), t("km.dpd.table.subject", { subject: subjectCode(s.subject) }))}
                      </th>
                      <Values rowKey={`${k.km}|${s.subject}`} rowLabel={`${row}, ${s.subject}`} cells={s.cells} missed={k.missed} />
                    </tr>
                  ))
                : []),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The open Kennismetingen after a tap on `km`'s row. */
export function toggleKm(open: ReadonlySet<number>, km: number): ReadonlySet<number> {
  const next = new Set(open);
  if (!next.delete(km)) next.add(km);
  return next;
}

/**
 * The five activity cells of one row: "correct (total)" on its band colour, or `–`.
 * `strong` (a Kennismeting row) fills the cell; a subject row gets a light tint of the band
 * with a band-coloured edge. `missed` (DPD greyed it out) shows every cell grey.
 */
function Values({ rowKey, rowLabel, cells, strong, missed }: { rowKey: string; rowLabel: string; cells: Cells; strong?: boolean; missed?: boolean }) {
  const { t } = useTranslation();
  return ACTIVITIES.map((a) => {
    const c = cells[a];
    const band = c && !missed ? kmBand(c.correct, c.total) : "none";
    const color = band !== "none" ? BAND_COLOR[band] : undefined;
    const style = !color
      ? undefined
      : strong
        ? { background: color, color: CELL_INK }
        : { background: `color-mix(in oklab, ${color} 28%, transparent)`, boxShadow: `inset 0 0 0 2px ${color}` };
    const title = !c
      ? undefined
      : missed
        ? t("km.dpd.table.missedCellLabel", { row: rowLabel, activity: ACTIVITY_NAME[a], total: c.total })
        : t("km.dpd.table.cellLabel", { row: rowLabel, activity: ACTIVITY_NAME[a], correct: c.correct, total: c.total });
    return (
      <td
        key={a}
        data-row={rowKey}
        data-activity={a}
        data-missed={missed || undefined}
        style={style}
        className={cn(
          "rounded-[10px] px-1.5 sm:rounded-[12px] sm:px-2.5",
          strong ? "h-11 min-w-10 sm:h-12 sm:min-w-16" : "h-9 min-w-10 sm:h-10 sm:min-w-16",
          !c ? "text-center text-sm text-muted-foreground" : !color && "bg-track text-muted-foreground",
          c && !strong && color && "text-foreground",
          missed && c && !strong && "bg-transparent shadow-[inset_0_0_0_2px_var(--color-track)]",
          strong && c && !missed && "shadow-[inset_0_0_0_2px_rgb(0_0_0/0.12)]",
        )}
        title={title}
      >
        {c ? (
          <span className="flex flex-col leading-none sm:flex-row sm:items-baseline sm:gap-1">
            <span className={cn("font-semibold", strong ? "text-[15px] sm:text-base" : "text-sm sm:text-[15px]")}>{c.correct}</span>
            <small className={cn("text-[11px] font-semibold sm:text-xs", !strong && color && "text-muted-foreground")}>({c.total})</small>
          </span>
        ) : (
          "–"
        )}
      </td>
    );
  });
}
