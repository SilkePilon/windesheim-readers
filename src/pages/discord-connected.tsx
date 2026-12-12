import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Check, CircleAlert, Hourglass, TimerOff, Undo2, type LucideIcon } from "lucide-react";
import { AppLayout } from "@/components/app-layout";
import { Page, PageSpinner } from "@/components/page";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/queries";
import { connectedName, connectStatus, oauthStartUrl, type ConnectStatus } from "@/lib/discord";
import { cn } from "@/lib/utils";

const TILE: Record<ConnectStatus, { icon: LucideIcon; className: string }> = {
  ok: { icon: Check, className: "bg-success text-success-foreground shadow-[0_4px_0_var(--success-shade)]" },
  taken: { icon: CircleAlert, className: "bg-danger text-danger-foreground shadow-[0_4px_0_var(--danger-shade)]" },
  error: { icon: CircleAlert, className: "bg-danger text-danger-foreground shadow-[0_4px_0_var(--danger-shade)]" },
  expired: { icon: TimerOff, className: "bg-warning text-warning-foreground shadow-[0_4px_0_var(--warning-shade)]" },
  cancelled: { icon: Undo2, className: "bg-info text-info-foreground shadow-[0_4px_0_var(--info-shade)]" },
  unavailable: { icon: Hourglass, className: "bg-info text-info-foreground shadow-[0_4px_0_var(--info-shade)]" },
};

/**
 * /discord/connected?status=ok|taken|cancelled|expired|error|unavailable(&intent=roles|link)
 * (&from=discord)(&name=…): where the OAuth callback lands after Discord's consent screen.
 * `from=discord`: the flow started on Discord's Linked Roles page, so "go back to Discord" (a
 * flow from the profile is already in the site's tab). Public, so a visitor who logged out in
 * between still reads what happened: in the app shell when logged in, standalone otherwise.
 */
export default function DiscordConnectedPage() {
  const { data: me, isLoading } = useMe();
  if (isLoading) return <PageSpinner />;
  if (me)
    return (
      <AppLayout>
        <Connected />
      </AppLayout>
    );
  return (
    <div className="min-h-dvh pb-8">
      <Connected />
    </div>
  );
}

function Connected() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const status = connectStatus(params.get("status"));
  const intent = params.get("intent");
  const link = intent === "link";
  const fromDiscord = params.get("from") === "discord";
  const k = (key: string) => t(`discordConnected.${key}`);
  const toProfile = (variant: "chunky" | "chunky-surface") => (
    <Button asChild variant={variant} size="lg">
      <Link to="/profile">{k("toProfile")}</Link>
    </Button>
  );

  if (status === "ok") {
    // From the URL: shown as text only.
    const name = connectedName(params.get("name"));
    return (
      <Result status={status} title={k(link ? "okLinkTitle" : "okTitle")} text={k(link ? "okLink" : "ok")}>
        {name && <p className="mt-1 text-sm font-bold break-words">{t("discordConnected.account", { name })}</p>}
        {fromDiscord && <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm font-bold text-balance">{k("back")}</p>}
        <div className="mt-5">{toProfile("chunky")}</div>
      </Result>
    );
  }
  const retry = status !== "taken" && status !== "unavailable";
  return (
    <Result status={status} title={k(`${status}Title`)} text={k(status)}>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        {/* The same flow again: linking, and roles from the profile, straight to Discord (like the
            profile's buttons); roles from Discord (or an unknown flow) through their own page. No
            retry when taken (the other profile has to unlink first) or unavailable (the admin has
            to act). */}
        {retry ? (
          <Button asChild variant="chunky" size="lg">
            {link || (intent === "roles" && !fromDiscord) ? (
              <a href={oauthStartUrl(link ? "link" : "roles")}>{k("retry")}</a>
            ) : (
              <Link to="/discord/roles">{k("retry")}</Link>
            )}
          </Button>
        ) : null}
        {toProfile(retry ? "chunky-surface" : "chunky")}
      </div>
    </Result>
  );
}

function Result({ status, title, text, children }: { status: ConnectStatus; title: string; text: string; children: ReactNode }) {
  const { icon: Icon, className } = TILE[status];
  return (
    <Page className="max-w-xl">
      <Card className="items-center gap-0 p-6 text-center">
        <span aria-hidden className={cn("grid size-16 place-items-center rounded-[20px]", className)}>
          <Icon className="size-8" strokeWidth={status === "ok" ? 3 : 2.5} />
        </span>
        <h1 className="mt-4 font-heading text-xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm font-semibold text-balance text-muted-foreground">{text}</p>
        {children}
      </Card>
    </Page>
  );
}
