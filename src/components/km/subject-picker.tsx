import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface PickerSubject {
  id: string;
  /** Full name, e.g. "Gebruikersinteractie". */
  name: string;
  /** Short code for phones, e.g. "GI". */
  code: string;
}

/** Each subject's phone label: its code, or (when two codes clash) the start of its name. */
export function shortLabels(subjects: PickerSubject[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const s of subjects) count.set(s.code, (count.get(s.code) ?? 0) + 1);
  return new Map(subjects.map((s) => [s.id, (count.get(s.code) ?? 0) > 1 ? s.name.trim().slice(0, 4) : s.code]));
}

/**
 * The subject chips above Flashcards, Samenvatting and Luisteren. The chips wrap, so none is ever
 * cut off. Phones show the short code (see `shortLabels`), except on the picked subject, which shows its full name;
 * from `sm` every chip shows the full name. `allLabel` adds an "all subjects" chip (value "").
 */
export function SubjectPicker({
  subjects,
  value,
  onChange,
  label,
  allLabel,
  className,
}: {
  subjects: PickerSubject[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  allLabel?: string;
  className?: string;
}) {
  const short = shortLabels(subjects);
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {allLabel && (
        <Chip on={!value} onClick={() => onChange("")}>
          {allLabel}
        </Chip>
      )}
      {subjects.map((s) => {
        const on = value === s.id;
        return (
          <Chip key={s.id} on={on} onClick={() => onChange(s.id)} title={s.name} ariaLabel={s.name}>
            <span lang="nl" aria-hidden className={cn("sm:hidden", on && "hidden")}>
              {short.get(s.id)}
            </span>
            <span lang="nl" aria-hidden className={cn("hidden sm:inline", on && "inline")}>
              {s.name}
            </span>
          </Chip>
        );
      })}
    </div>
  );
}

function Chip({ on, onClick, title, ariaLabel, children }: { on: boolean; onClick: () => void; title?: string; ariaLabel?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={ariaLabel}
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 max-w-full min-w-11 items-center justify-center rounded-full px-3.5 text-sm font-extrabold whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        on ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent",
      )}
    >
      <span className="min-w-0 truncate">{children}</span>
    </button>
  );
}
