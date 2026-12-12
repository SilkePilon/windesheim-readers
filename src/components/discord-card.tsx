import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DiscordIcon } from "@/components/discord-icon";
import { api } from "@/lib/api";
import { notify } from "@/lib/notify";
import { errorText } from "@/lib/error-text";
import { discordKeys, meDiscordQuery, oauthStartUrl, type MeDiscord } from "@/lib/discord";

/**
 * Profile card for the Discord bot: the linked account with an unlink button, or how to link.
 * With one-click linking set up (OAuth) it also offers "Koppel met Discord", and "Rollen
 * aanzetten" for a linked account without Linked Roles. Hidden when the site has no Discord
 * bot (404) or the bot isn't set up and nothing is linked.
 */
export function DiscordCard() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data } = useQuery(meDiscordQuery);
  if (!data) return null;
  if (!data.linked && !data.invite && !data.botOnline && !data.oauthReady) return null;

  const unlink = async () => {
    setBusy(true);
    try {
      await api.del("/me/discord");
      qc.setQueryData<MeDiscord | null>(discordKeys.me, (d) => (d ? { ...d, linked: null, roles: false } : d));
      setConfirm(false);
      notify.success(t("profile.discord.unlinked"));
    } catch (e) {
      notify.error(errorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="discord-title">
      <h2 id="discord-title" className="mt-8 font-heading text-base font-semibold">
        {t("profile.discord.title")}
      </h2>
      <Card className="mt-2 flex-row flex-wrap items-center gap-3 px-4 py-3.5">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-[#5865F2] text-white shadow-[0_3px_0_#4752c4]">
          <DiscordIcon className="size-[22px]" />
        </span>
        {data.linked ? (
          <>
            <div className="min-w-0 flex-1 basis-40">
              <p className="text-sm font-bold break-words">{t("profile.discord.linked", { name: data.linked.discordName })}</p>
              <p className="text-xs font-semibold text-muted-foreground">
                {t("profile.discord.linkedSince", { date: new Date(data.linked.linkedAt).toLocaleDateString(i18n.language, { day: "numeric", month: "long", year: "numeric" }) })}
              </p>
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
              {data.oauthReady && !data.roles && (
                <Button asChild variant="chunky">
                  {/* A page load: the server sends the browser on to Discord. */}
                  <a href={oauthStartUrl("roles")}>{t("profile.discord.enableRoles")}</a>
                </Button>
              )}
              <Button variant="destructive" onClick={() => setConfirm(true)}>
                {t("profile.discord.unlink")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="min-w-0 flex-1 basis-48 text-sm font-semibold text-muted-foreground">{t("profile.discord.notLinked")}</p>
            {(data.oauthReady || data.invite) && (
              <div className="ml-auto flex flex-wrap gap-2">
                {data.oauthReady && (
                  <Button asChild variant="chunky">
                    <a href={oauthStartUrl("link")}>{t("profile.discord.oauth")}</a>
                  </Button>
                )}
                {data.invite && (
                  <Button asChild variant="flat">
                    <a href={data.invite} target="_blank" rel="noreferrer">
                      {t("profile.discord.addBot")} <ExternalLink />
                    </a>
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </Card>

      <AlertDialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("profile.discord.unlinkTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("profile.discord.unlinkText")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void unlink();
              }}
            >
              {busy && <Spinner />} {t("profile.discord.unlink")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
