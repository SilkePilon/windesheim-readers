import { useTranslation } from "react-i18next";
import { Flag } from "@/components/flag";
import { setLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const LOCALES = [
  ["nl", "Nederlands"],
  ["en", "English"],
] as const;

/** Segmented Nederlands / English toggle with flags (login page and profile settings). */
export function LanguageToggle({ onChange, className }: { onChange?: (l: "nl" | "en") => void; className?: string }) {
  const { t, i18n } = useTranslation();
  return (
    <div role="group" aria-label={t("profile.language")} className={cn("inline-flex gap-[3px] rounded-[12px] bg-background p-[3px]", className)}>
      {LOCALES.map(([l, label]) => {
        const on = i18n.language === l;
        return (
          <button
            key={l}
            type="button"
            aria-pressed={on}
            onClick={() => {
              if (on) return;
              setLocale(l);
              onChange?.(l);
            }}
            className={cn(
              "inline-flex min-h-[34px] items-center gap-2 rounded-[9px] px-2.5 text-[13px] font-extrabold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              on ? "bg-card text-primary shadow-[0_2px_0_var(--chunky)]" : "text-muted-foreground hover:text-foreground [&>span]:opacity-75",
            )}
          >
            <Flag locale={l} />
            {label}
          </button>
        );
      })}
    </div>
  );
}
