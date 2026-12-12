import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowRight } from "lucide-react";
import { Page, PageHeader, PageError, PageSpinner } from "@/components/page";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Notice } from "@/components/notice";
import { DiscordIcon } from "@/components/discord-icon";
import { meDiscordQuery, oauthStartUrl } from "@/lib/discord";

/**
 * /discord/roles: the Linked Roles verification URL Discord sends students to. Login comes
 * first (RequireAuth keeps the path); then the browser goes on to Discord's consent screen via
 * /api/discord/oauth/start, or the page explains that the site's admin isn't done setting up.
 */
export default function DiscordRolesPage() {
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch, isFetching } = useQuery(meDiscordQuery);
  const ready = !!data?.oauthReady;
  const sent = useRef(false);
  useEffect(() => {
    if (!ready || sent.current) return;
    sent.current = true;
    // replace: Back from Discord's screen doesn't land here and bounce straight back. Marked as
    // from Discord: the result page says to go back there.
    window.location.replace(oauthStartUrl("roles", "discord"));
  }, [ready]);

  return (
    <Page className="max-w-xl">
      <PageHeader title={t("discordRoles.title")} description={t("discordRoles.description")} />
      {isLoading ? (
        <PageSpinner />
      ) : isError ? (
        <PageError onRetry={() => void refetch()} retrying={isFetching} />
      ) : ready ? (
        <Card className="items-center gap-0 p-6 text-center">
          <span aria-hidden className="grid size-16 place-items-center rounded-[20px] bg-[#5865F2] text-white shadow-[0_4px_0_#4752c4]">
            <DiscordIcon className="size-8" />
          </span>
          <h2 className="mt-4 flex items-center gap-2 font-heading text-xl font-semibold">
            <Spinner className="size-5 text-muted-foreground" /> {t("discordRoles.redirecting")}
          </h2>
          <p className="mt-2 text-sm font-semibold text-balance text-muted-foreground">{t("discordRoles.redirectingHint")}</p>
          {/* In case the browser doesn't go by itself. */}
          <Button asChild variant="chunky" size="lg" className="mt-5">
            <a href={oauthStartUrl("roles", "discord")}>
              {t("discordRoles.continue")} <ArrowRight />
            </a>
          </Button>
        </Card>
      ) : (
        <Notice
          tone="info"
          title={t("discordRoles.notReadyTitle")}
          description={t("discordRoles.notReady")}
          action={
            <Button asChild variant="chunky-surface" size="lg">
              <Link to="/profile">{t("discordRoles.toProfile")}</Link>
            </Button>
          }
        />
      )}
    </Page>
  );
}
