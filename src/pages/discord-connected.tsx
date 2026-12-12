import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Check, CircleAlert, TimerOff, Undo2, type LucideIcon } from "lucide-react";
import { AppLayout } from "@/components/app-layout";
import { Page, PageSpinner } from "@/components/page";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/queries";
import { connectStatus, type ConnectStatus } from "@/lib/discord";
import { cn } from "@/lib/utils";

const TILE: Record<ConnectStatus, { icon: LucideIcon; className: string }> = {
  ok: { icon: Check, className: "bg-success text-white shadow-[0_4px_0_var(--success-shade)]" },
  taken: { icon: CircleAlert, className: "bg-danger text-danger-foreground shadow-[0_4px_0_var(--danger-shade)]" },
  error: { icon: CircleAlert, className: "bg-danger text-danger-foreground shadow-[0_4px_0_var(--danger-shade)]" },
  expired: { icon: TimerOff, className: "bg-warning text-warning-foreground shadow-[0_4px_0_var(--warning-shade)]" },
  cancelled: { icon: Undo2, className: "bg-info text-info-foreground shadow-[0_4px_0_var(--info-shade)]" },
};

/**
 * /discord/connected?status=ok|taken|cancelled|expired|error(&intent=roles|link): where the
 * OAuth callback lands after Discord's consent screen. Public, so a visitor who logged out in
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
  const k = (key: string) => t(`discordConnected.${key}`);
  const toProfile = (variant: "chunky" | "chunky-surface") => (
    <Button asChild variant={variant} size="lg">
      <Link to="/profile">{k("toProfile")}</Link>
    </Button>
  );

  if (status === "ok") {
    const link = params.get("intent") === "link";
    return (
      <Result status={status} title={k(link ? "okLinkTitle" : "okTitle")} text={k(link ? "okLink" : "ok")}>
        <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm font-bold text-balance">{k("back")}</p>
        <div className="mt-5">{toProfile("chunky")}</div>
      </Result>
    );
  }
  return (
    <Result status={status} title={k(`${status}Title`)} text={k(status)}>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        {/* Taken: trying again changes nothing, the other profile has to unlink first. */}
        {status !== "taken" && (
          <Button asChild variant="chunky" size="lg">
            <Link to="/discord/roles">{k("retry")}</Link>
          </Button>
        )}
        {toProfile(status === "taken" ? "chunky" : "chunky-surface")}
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
