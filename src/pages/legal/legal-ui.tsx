import type { ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/card";
import { Page } from "@/components/page";
import { LEGAL } from "@shared/legal";

/** The layout of /privacy and /terms: title, date, a short summary, then numbered sections. */
export function LegalDoc({ title, updated, summary, children }: { title: string; updated: string; summary: ReactNode; children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const date = new Date(`${updated}T12:00:00`).toLocaleDateString(i18n.language === "en" ? "en-GB" : "nl-NL", { day: "numeric", month: "long", year: "numeric" });
  return (
    <Page className="max-w-2xl">
      <header className="py-4 md:py-8">
        <h1 className="font-heading text-[26px] leading-tight font-semibold md:text-4xl">{title}</h1>
        <p className="mt-2 text-sm font-bold text-muted-foreground">{t("legal.updated", { date })}</p>
      </header>
      <div className="flex flex-col gap-4">
        <Card className="gap-0 bg-primary/5 p-5 md:p-6">
          <h2 className="font-heading text-lg font-semibold">{t("legal.summary")}</h2>
          <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-[15px] leading-relaxed marker:text-primary">{summary}</ul>
        </Card>
        {children}
        <p className="px-1 text-sm text-muted-foreground">
          {t("legal.questions")} <Mail />
        </p>
      </div>
    </Page>
  );
}

export function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <Card className="gap-0 p-5 md:p-6" id={`s${n}`}>
      <h2 className="font-heading text-lg font-semibold">
        <span className="mr-2 text-primary tabular-nums">{n}.</span>
        {title}
      </h2>
      <div className="mt-3 flex flex-col gap-3 text-[15px] leading-relaxed text-muted-foreground [&_strong]:font-bold [&_strong]:text-foreground">
        {children}
      </div>
    </Card>
  );
}

export function Ul({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-primary">{children}</ul>;
}

/** One processing purpose: what is kept, on which legal ground, and for how long. */
export function Purpose({ title, data, basis, keep, children }: { title: string; data: ReactNode; basis: ReactNode; keep: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl border-2 border-background bg-background/40 p-4">
      <h3 className="font-heading text-base font-semibold text-foreground">{title}</h3>
      <dl className="mt-2 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8.5rem_1fr]">
        <dt className="font-bold text-foreground">{t("legal.data")}</dt>
        <dd>{data}</dd>
        <dt className="font-bold text-foreground">{t("legal.basis")}</dt>
        <dd>{basis}</dd>
        <dt className="font-bold text-foreground">{t("legal.keep")}</dt>
        <dd>{keep}</dd>
      </dl>
      {children && <div className="mt-2 text-sm">{children}</div>}
    </div>
  );
}

const LINK = "rounded-sm font-bold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

export function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
      {children}
    </a>
  );
}

export function To({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={LINK}>
      {children}
    </Link>
  );
}

export function Mail() {
  return (
    <a href={`mailto:${LEGAL.contactEmail}`} className={`${LINK} break-all`}>
      {LEGAL.contactEmail}
    </a>
  );
}
