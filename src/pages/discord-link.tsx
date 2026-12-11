import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import { ArrowRight, Check } from "lucide-react";
import { Page, PageHeader, PageError, PageSpinner } from "@/components/page";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Notice } from "@/components/notice";
import { PlayerAvatar } from "@/components/game/player-avatar";
import { DiscordIcon } from "@/components/discord-icon";
import { api, ApiError } from "@/lib/api";
import { errorText } from "@/lib/error-text";
import { useMe } from "@/lib/queries";
import { discordKeys, formatLinkCode, isLinkCode, normalizeLinkCode } from "@/lib/discord";

/**
 * /discord/link?code=ABCD-EFGH: the student confirms linking the Discord account that ran
 * /link to their site account. Without a code (or after a bad one) they can type it in.
 */
export default function DiscordLinkPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const code = normalizeLinkCode(params.get("code") ?? "");
  const setCode = (c: string | null) => setParams(c ? { code: formatLinkCode(c) } : {}, { replace: true });

  return (
    <Page className="max-w-xl">
      <PageHeader title={t("discordLink.title")} description={t("discordLink.description")} />
      {isLinkCode(code) ? <Confirm key={code} code={code} onOtherCode={() => setCode(null)} /> : <CodeForm initial={params.get("code") ?? ""} onSubmit={setCode} />}
    </Page>
  );
}

function CodeForm({ initial, onSubmit }: { initial: string; onSubmit: (code: string) => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(!!initial);
  const code = normalizeLinkCode(value);
  const invalid = touched && !isLinkCode(code);
  return (
    <Card className="gap-0 p-5">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (isLinkCode(code)) onSubmit(code);
        }}
      >
        <Field data-invalid={invalid || undefined}>
          <FieldLabel htmlFor="link-code">{t("discordLink.code")}</FieldLabel>
          <Input
            id="link-code"
            value={value}
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            placeholder="ABCD-EFGH"
            aria-invalid={invalid || undefined}
            onChange={(e) => {
              setValue(e.target.value);
              setTouched(false);
            }}
            className="h-12 text-center font-mono text-xl tracking-[0.2em] uppercase placeholder:tracking-[0.2em]"
          />
          {invalid ? <FieldError>{t("discordLink.codeInvalid")}</FieldError> : <FieldDescription>{t("discordLink.codeHint")}</FieldDescription>}
        </Field>
        <Button type="submit" variant="chunky" size="xl" className="mt-5 w-full">
          {t("discordLink.check")} <ArrowRight />
        </Button>
      </form>
    </Card>
  );
}

function Confirm({ code, onOtherCode }: { code: string; onOtherCode: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const peek = useQuery({
    queryKey: discordKeys.link(code),
    queryFn: () => api.get<{ discordName: string; expiresAt: number }>(`/discord/link/${code}`),
    retry: false,
    staleTime: Infinity,
  });
  const link = useMutation({
    mutationFn: () => api.post<{ discordName: string }>("/discord/link", { code }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: discordKeys.me });
      // The code is used up: never show its confirm screen again.
      qc.removeQueries({ queryKey: discordKeys.link(code) });
    },
  });

  const failed = (link.error ?? peek.error) as unknown;
  const failCode = failed instanceof ApiError ? failed.code : null;
  const otherCode = (
    <Button variant="chunky-surface" size="lg" onClick={onOtherCode}>
      {t("discordLink.otherCode")}
    </Button>
  );

  if (link.isSuccess)
    return (
      <Card className="items-center gap-0 p-6 text-center">
        <div className="grid size-16 place-items-center rounded-[20px] bg-success text-white shadow-[0_4px_0_var(--success-shade)]">
          <Check className="size-8" strokeWidth={3} />
        </div>
        <h2 className="mt-4 font-heading text-xl font-semibold">{t("discordLink.doneTitle")}</h2>
        <p className="mt-2 text-sm font-semibold text-balance text-muted-foreground">{t("discordLink.done", { discord: link.data.discordName })}</p>
        <Button asChild variant="chunky" size="lg" className="mt-5">
          <Link to="/profile">{t("discordLink.toProfile")}</Link>
        </Button>
      </Card>
    );
  if (failCode === "INVALID_CODE")
    return <Notice tone="warning" title={t("discordLink.invalidTitle")} description={t("discordLink.invalid")} action={otherCode} />;
  if (failCode === "DISCORD_TAKEN")
    return <Notice tone="danger" title={t("discordLink.takenTitle")} description={t("discordLink.taken")} action={otherCode} />;
  if (peek.isLoading || !me) return <PageSpinner />;
  if (peek.isError) return <PageError onRetry={() => void peek.refetch()} retrying={peek.isFetching} />;
  const info = peek.data!;
  const name = me.user.displayName;

  return (
    <Card className="gap-0 p-5">
      <div className="flex items-center justify-center gap-3" aria-hidden>
        <span className="grid size-14 place-items-center rounded-full bg-[#5865F2] text-white shadow-[0_4px_0_#4752c4]">
          <DiscordIcon className="size-7" />
        </span>
        <ArrowRight className="size-5 text-muted-foreground" />
        <PlayerAvatar name={name} two className="size-14 bg-primary text-lg text-primary-foreground shadow-[0_4px_0_var(--primary-shade)]" />
      </div>
      <h2 className="mt-5 text-center font-heading text-xl font-semibold">{t("discordLink.confirmTitle")}</h2>
      <p className="mt-2 text-center text-sm font-semibold text-balance break-words text-muted-foreground">
        <Trans
          i18nKey="discordLink.confirm"
          values={{ discord: info.discordName, name }}
          components={{ b: <b className="font-extrabold text-foreground" /> }}
        />
      </p>
      <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-center text-xs font-semibold text-balance text-muted-foreground">{t("discordLink.confirmWarn")}</p>
      <p className="mt-2 text-center text-xs font-semibold text-muted-foreground">
        {t("discordLink.expires", { time: new Date(info.expiresAt).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" }) })}
      </p>
      {link.isError && (
        <Notice variant="inset" className="mt-4" title={errorText(link.error, t)} />
      )}
      <div className="mt-5 flex flex-col gap-3">
        <Button variant="chunky" size="xl" disabled={link.isPending} onClick={() => link.mutate()}>
          {link.isPending && <Spinner />} {t("discordLink.link")}
        </Button>
        <Button variant="ghost" onClick={onOtherCode}>
          {t("discordLink.otherCode")}
        </Button>
      </div>
    </Card>
  );
}
