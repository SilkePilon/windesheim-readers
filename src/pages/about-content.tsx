import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ArrowUpRight, ChevronRight, Container, GitFork, Heart, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Page } from "@/components/page";
import { HomelabCard } from "@/components/homelab-card";

const REPO = "https://github.com/SilkePilon/windesheim-readers";
const DEPLOY = `${REPO}#deploying`;
const LICENSE = `${REPO}/blob/main/LICENSE`;
const MAKER = "https://github.com/SilkePilon";
const INLINE_LINK =
  "rounded-sm font-bold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

function ExternalButton({ href, children }: { href: string; children: string }) {
  return (
    <Button asChild variant="chunky" size="xl" className="mt-4 w-full sm:w-auto">
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <ArrowUpRight />
      </a>
    </Button>
  );
}

function LegalLink({ to, children }: { to: string; children: string }) {
  return (
    <Button asChild variant="chunky" size="xl" className="sm:flex-1">
      <Link to={to}>
        {children}
        <ChevronRight />
      </Link>
    </Button>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <Card className="p-5 md:p-6">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary [&_svg]:size-5">{icon}</span>
        <h2 className="font-heading text-lg font-semibold">{title}</h2>
      </div>
      {children}
    </Card>
  );
}

/** The page body without a shell, so it renders the same logged in or out (and tests need no app providers). */
export function AboutContent() {
  const { t } = useTranslation();
  return (
    <Page className="max-w-2xl">
      <header className="flex flex-col items-center py-4 text-center md:py-8">
        <img src="/brand/logo.svg" alt="" className="size-20 md:size-24" />
        <h1 className="mt-3 font-heading text-[26px] leading-tight font-semibold md:text-4xl">{t("app.name")}</h1>
        <p className="mt-2 max-w-md text-balance text-base font-bold text-muted-foreground md:text-lg">{t("about.hero")}</p>
      </header>

      <div className="flex flex-col gap-4">
        <Section icon={<Heart />} title={t("about.whyTitle")}>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{t("about.why")}</p>
        </Section>

        <Section icon={<GitFork />} title={t("about.openTitle")}>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            <Trans
              i18nKey="about.open"
              components={{ license: <a href={LICENSE} target="_blank" rel="noopener noreferrer" className={INLINE_LINK} /> }}
            />
          </p>
          {/* The code is open, the readers are not: they stay behind the Windesheim login. */}
          <p className="mt-3 flex gap-2.5 rounded-2xl bg-muted/60 p-3.5 text-sm leading-relaxed font-semibold text-muted-foreground">
            <Lock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>{t("about.openNote")}</span>
          </p>
          <ExternalButton href={REPO}>
            {t("about.openButton")}
          </ExternalButton>
        </Section>

        <Section icon={<Container />} title={t("about.hostTitle")}>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{t("about.host")}</p>
          <ExternalButton href={DEPLOY}>
            {t("about.hostButton")}
          </ExternalButton>
        </Section>

        <HomelabCard />

        <Section icon={<ShieldCheck />} title={t("about.legalTitle")}>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{t("about.legal")}</p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <LegalLink to="/privacy">{t("about.privacy")}</LegalLink>
            <LegalLink to="/terms">{t("about.terms")}</LegalLink>
          </div>
        </Section>

        <Card className="flex-row items-center gap-4 p-5 md:p-6">
          {/* Wrapped: Card styles a first-child <img> as a cover photo (square top, no top padding). */}
          <div className="size-20 shrink-0 overflow-hidden rounded-full bg-track shadow-[0_4px_0_var(--chunky)] md:size-24">
            <img
              src="/brand/maker.jpg"
              alt={t("about.makerPhotoAlt")}
              width={192}
              height={192}
              loading="lazy"
              className="size-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">{t("about.makerTitle")}</p>
            <h2 className="font-heading text-xl font-semibold">Silke Pilon</h2>
            <p className="text-sm font-semibold text-muted-foreground">{t("about.makerRole")}</p>
            <a
              href={MAKER}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1 rounded-md text-sm font-bold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {t("about.makerLink")}
              <ArrowUpRight className="size-4" />
            </a>
          </div>
        </Card>
      </div>
    </Page>
  );
}
