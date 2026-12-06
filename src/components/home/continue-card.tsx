import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ArrowRight, PartyPopper } from "lucide-react";
import type { PathNode } from "@shared/path";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The one lesson to do next, as the page's focal point. With every lesson done it
 * points to review instead.
 */
export function ContinueCard({ node, className }: { node: PathNode | undefined; className?: string }) {
  const { t } = useTranslation();
  const shell = cn(
    "flex flex-col gap-4 rounded-[24px] bg-primary p-5 text-primary-foreground shadow-[0_5px_0_var(--primary-shade)] md:p-6",
    className,
  );

  if (!node) {
    return (
      <div className={shell}>
        <PartyPopper className="size-7" aria-hidden />
        <div className="flex flex-col gap-1">
          <h2 className="font-heading text-xl font-semibold text-balance">{t("home.allDone")}</h2>
          <p className="text-sm font-semibold opacity-85">{t("home.allDoneHint")}</p>
        </div>
        <Button variant="chunky-surface" size="xl" asChild className="mt-auto self-start text-primary [--shade:rgb(0_0_0/0.18)]">
          <Link to="/review">
            {t("nav.review")} <ArrowRight />
          </Link>
        </Button>
      </div>
    );
  }

  const started = node.mastery > 0;
  return (
    <div className={shell}>
      <p className="text-sm font-extrabold tracking-wide uppercase opacity-80">
        {t(started ? "home.continueHeading" : "home.startHeading")}
      </p>
      <div className="flex flex-col gap-1">
        <span className="text-sm font-bold opacity-85 tabular-nums">
          {t("common.week", { n: node.week })} · {node.code}
        </span>
        <h2 className="line-clamp-3 font-heading text-2xl leading-tight font-semibold text-balance">{node.title}</h2>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-1">
        <Segments level={node.level} />
        <Button variant="chunky-surface" size="xl" asChild className="text-primary [--shade:rgb(0_0_0/0.18)]">
          <Link to={`/lesson/${node.id}`}>
            {t(started ? "home.continue" : "home.start")} <ArrowRight />
          </Link>
        </Button>
      </div>
    </div>
  );
}

/** The 5-segment level bar, recoloured for the primary surface. */
function Segments({ level }: { level: number }) {
  const { t } = useTranslation();
  const filled = Math.max(0, Math.min(5, Math.round(level)));
  return (
    <div role="img" aria-label={t("common.levelOf", { n: filled })} className="flex w-28 gap-1">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={cn("h-2 flex-1 rounded-full", i < filled ? "bg-primary-foreground" : "bg-primary-foreground/25")} />
      ))}
    </div>
  );
}
