import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface StatItem {
  icon: LucideIcon;
  /** null while loading: a pulsing placeholder takes the number's place. */
  value: number | null;
  label: string;
  tone?: "warning";
}

/** A row of three chunky stat tiles: icon, number, label. */
export function StatTiles({ items }: { items: StatItem[] }) {
  const { i18n } = useTranslation();
  return (
    <div className="grid grid-cols-3 gap-2.5">
      {items.map(({ icon: Icon, value, label, tone }) => (
        <Card key={label} className="items-center gap-0.5 rounded-[20px] px-2 py-3 text-center">
          <Icon aria-hidden className={cn("mb-0.5 size-[18px]", tone === "warning" ? "text-warning-shade dark:text-warning" : "text-primary")} strokeWidth={2.4} />
          {value == null ? (
            <span aria-hidden className="my-[3px] h-[22px] w-10 animate-pulse rounded-md bg-track motion-reduce:animate-none" />
          ) : (
            <span className={cn("font-heading text-[22px] leading-tight font-semibold tabular-nums", tone === "warning" && "text-warning-shade dark:text-warning")}>
              {value.toLocaleString(i18n.language)}
            </span>
          )}
          <span className="text-[11px] leading-tight font-bold text-muted-foreground">{label}</span>
        </Card>
      ))}
    </div>
  );
}
