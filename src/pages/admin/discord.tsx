import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Activity, Check, ChevronDown, Copy, ExternalLink, Headphones, ListChecks, Play, Plus, RotateCw, Square, Swords, Trash2, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageError, PageSpinner } from "@/components/page";
import { Notice } from "@/components/notice";
import { DiscordIcon } from "@/components/discord-icon";
import { Pill, type PillTone } from "@/components/admin/status-pill";
import { GuildIcon, GuildItem, discordErrorText } from "@/components/admin/discord-guild";
import { api } from "@/lib/api";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { discordKeys, durationParts, fillDays, isSnowflake, type AdminDiscordView, type BotState, type DiscordEvent } from "@/lib/discord";

const STATE_TONE: Record<BotState, PillTone> = { off: "track", starting: "busy", online: "success", reconnecting: "busy", error: "danger" };
/** Event kinds shown as totals in the stats card, in this order. */
const STAT_KINDS = ["quiz", "battle_start", "daily_answer", "flashcards", "listen_start", "activity_open"] as const;
/** Kinds in the per-server table (the most telling ones; the rest are in the totals). */
const SERVER_KINDS = ["quiz", "battle_start", "daily_answer", "listen_start"] as const;

const time = (ms: number, lang: string) => new Date(ms).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
const dateTime = (ms: number, lang: string) =>
  new Date(ms).toLocaleString(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function duration(ms: number, t: TFunction) {
  const { d, h, m } = durationParts(ms);
  if (d) return t("admin.discordBot.duration.d", { d, h });
  if (h) return t("admin.discordBot.duration.h", { h, m });
  return t("admin.discordBot.duration.m", { m });
}

export default function AdminDiscordPage() {
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: discordKeys.admin,
    queryFn: () => api.get<AdminDiscordView>("/admin/discord"),
    // Follow a (re)connecting bot closely; keep live events fresh while something runs.
    refetchInterval: (q) => {
      const v = q.state.data;
      if (!v) return false;
      if (v.status.state === "starting" || v.status.state === "reconnecting") return 5000;
      if (v.live.battles.length || v.live.listens.length) return 15_000;
      return false;
    },
  });
  if (isLoading) return <PageSpinner />;
  if (isError || !data) return <PageError title={t("admin.discordBot.loadFailed")} onRetry={() => void refetch()} retrying={isFetching} />;

  const online = data.status.state === "online";
  return (
    <>
      <p className="mb-4 text-muted-foreground">{t("admin.discordBot.intro")}</p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <ConnectionCard view={data} />
        <div className="grid gap-4">
          <StatsCard view={data} />
          <SetupCard view={data} />
          <RolesCard view={data} />
        </div>
      </div>
      <div className="mt-4 grid gap-4">
        <LiveCard view={data} />
        <Card variant="flat" className="gap-0 py-0">
          <CardHeader className="py-4">
            <CardTitle>{t("admin.discordBot.guilds.title")}</CardTitle>
          </CardHeader>
          <div className="border-t border-border">
            {data.guilds.length ? (
              // A single server opens right away.
              data.guilds.map((g) => <GuildItem key={g.guildId} guild={g} view={data} online={online} defaultOpen={data.guilds.length === 1} />)
            ) : (
              <p className="px-4 py-4 text-muted-foreground">{t("admin.discordBot.guilds.empty")}</p>
            )}
          </div>
        </Card>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <EventsCard view={data} />
          <ErrorsCard view={data} />
        </div>
      </div>
    </>
  );
}

// ---------- connection ----------

function ConnectionCard({ view }: { view: AdminDiscordView }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { config, status } = view;
  const [clientId, setClientId] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"save" | "restart" | null>(null);

  const appId = clientId ?? config.clientId;
  const appIdOk = appId === "" || isSnowflake(appId);
  const on = enabled ?? config.enabled;
  const body = {
    ...(enabled !== null && enabled !== config.enabled ? { enabled } : {}),
    ...(clientId !== null && clientId.trim() !== config.clientId ? { clientId: clientId.trim() } : {}),
    ...(token.trim() ? { token: token.trim() } : {}),
    ...(secret.trim() ? { clientSecret: secret.trim() } : {}),
  };
  const dirty = Object.keys(body).length > 0;

  const put = async (b: Record<string, unknown>) => {
    const v = await api.put<AdminDiscordView>("/admin/discord/config", b);
    qc.setQueryData(discordKeys.admin, v);
  };
  const reset = () => {
    setClientId(null);
    setToken("");
    setSecret("");
    setEnabled(null);
  };
  const save = async () => {
    setBusy("save");
    try {
      await put(body);
      reset();
      notify.success(t("common.saved"));
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setBusy(null);
    }
  };
  const clear = async (field: "token" | "clientSecret") => {
    setBusy("save");
    try {
      await put({ [field]: "" });
      notify.success(t("admin.discordBot.cleared"));
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setBusy(null);
    }
  };
  const restart = async () => {
    setBusy("restart");
    try {
      const v = await api.post<AdminDiscordView>("/admin/discord/restart");
      qc.setQueryData(discordKeys.admin, v);
      notify.success(t("admin.discordBot.restarted"));
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setBusy(null);
    }
  };

  const errorLine = status.error
    ? t(`admin.discordBot.errorCode.${status.error}`, { defaultValue: "" }) || t("admin.discordBot.errorUnknown", { code: status.error })
    : null;
  const secretPill = (set: boolean, fromEnv?: boolean) =>
    set ? <Pill tone="success">{fromEnv ? t("admin.discordBot.fromEnv") : t("admin.discordBot.set")}</Pill> : <Pill tone="track">{t("admin.discordBot.notSet")}</Pill>;

  return (
    <Card variant="flat">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <DiscordIcon className="size-4 text-[#5865F2]" /> {t("admin.discordBot.connection")}
          <Pill tone={STATE_TONE[status.state]} spin={status.state === "starting" || status.state === "reconnecting"} className="ml-auto" aria-live="polite">
            {t(`admin.discordBot.state.${status.state}`)}
          </Pill>
        </CardTitle>
        <CardDescription className="text-xs">{t("admin.discordBot.connectionHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        {(status.user || status.state === "online") && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-background p-3">
            {status.user?.avatar ? (
              <img src={status.user.avatar} alt="" className="size-10 rounded-full bg-track" />
            ) : (
              <span aria-hidden className="grid size-10 place-items-center rounded-full bg-[#5865F2] text-white">
                <DiscordIcon className="size-5" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{status.user?.tag ?? "…"}</p>
              {isOnline(status) && status.readyAt && (
                <p className="text-xs text-muted-foreground">
                  {t("admin.discordBot.uptime")} {duration(Date.now() - status.readyAt, t)}
                </p>
              )}
            </div>
            {isOnline(status) && (
              <dl className="flex gap-4 text-right">
                <Stat label={t("admin.discordBot.ping")} value={status.ping !== null ? `${status.ping} ms` : "–"} />
                <Stat label={t("admin.discordBot.servers")} value={String(status.guilds)} />
              </dl>
            )}
          </div>
        )}
        {errorLine && (
          <Notice
            variant="flat"
            tone={status.state === "error" ? "danger" : "warning"}
            title={errorLine}
            description={status.nextRetryAt ? t("admin.discordBot.retryAt", { time: time(status.nextRetryAt, i18n.language) }) : undefined}
          />
        )}

        <FieldGroup className="gap-4">
          <Field className="gap-1.5" data-invalid={!appIdOk || undefined}>
            <FieldLabel htmlFor="dc-app-id">{t("admin.discordBot.appId")}</FieldLabel>
            <Input
              id="dc-app-id"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              value={appId}
              maxLength={22}
              disabled={!!busy}
              aria-invalid={!appIdOk || undefined}
              onChange={(e) => setClientId(e.target.value.replace(/\s/g, ""))}
              className="font-mono"
            />
            {appIdOk ? <FieldDescription className="text-xs">{t("admin.discordBot.appIdHint")}</FieldDescription> : <FieldError>{t("admin.discordBot.appIdInvalid")}</FieldError>}
          </Field>
          <SecretField
            id="dc-token"
            label={t("admin.discordBot.token")}
            pill={secretPill(config.hasToken, config.tokenFromEnv)}
            value={token}
            onChange={setToken}
            stored={config.hasToken && !config.tokenFromEnv}
            clearLabel={t("admin.discordBot.clearToken")}
            onClear={() => clear("token")}
            disabled={!!busy}
          />
          <SecretField
            id="dc-secret"
            label={t("admin.discordBot.clientSecret")}
            hint={t("admin.discordBot.clientSecretHint")}
            pill={secretPill(config.hasClientSecret)}
            value={secret}
            onChange={setSecret}
            stored={config.hasClientSecret}
            clearLabel={t("admin.discordBot.clearSecret")}
            onClear={() => clear("clientSecret")}
            disabled={!!busy}
          />
          <div className="flex items-start justify-between gap-3">
            <label htmlFor="dc-enabled" className="min-w-0">
              <span className="block font-bold">{t("admin.discordBot.enabled")}</span>
              <span className="block text-xs text-muted-foreground">{t("admin.discordBot.enabledHint")}</span>
            </label>
            <Switch id="dc-enabled" size="lg" checked={on} disabled={!!busy} onCheckedChange={setEnabled} />
          </div>
        </FieldGroup>

        <div className="flex flex-wrap items-center gap-2">
          {dirty && (
            <>
              <Button disabled={!!busy || !appIdOk} onClick={save}>
                {busy === "save" && <Spinner />} {t("common.save")}
              </Button>
              <Button variant="ghost" disabled={!!busy} onClick={reset}>
                {t("common.cancel")}
              </Button>
            </>
          )}
          <span className="ml-auto flex flex-wrap gap-2">
            <Button variant="flat" disabled={!!busy || !config.enabled || !config.hasToken} onClick={restart}>
              {busy === "restart" ? <Spinner /> : <RotateCw />} {t("admin.discordBot.restart")}
            </Button>
            {view.invite && (
              <Button asChild variant="flat">
                <a href={view.invite} target="_blank" rel="noreferrer">
                  <Plus /> {t("admin.discordBot.invite")}
                </a>
              </Button>
            )}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

const isOnline = (s: AdminDiscordView["status"]) => s.state === "online";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] font-bold text-muted-foreground">{label}</dt>
      <dd className="font-heading font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function SecretField({
  id,
  label,
  hint,
  pill,
  value,
  onChange,
  stored,
  clearLabel,
  onClear,
  disabled,
}: {
  id: string;
  label: string;
  hint?: string;
  pill: ReactNode;
  value: string;
  onChange: (v: string) => void;
  stored: boolean;
  clearLabel: string;
  onClear: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Field className="gap-1.5">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {pill}
      </div>
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={stored ? t("admin.discordBot.keepPlaceholder") : t("admin.discordBot.newPlaceholder")}
          value={value}
          maxLength={200}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="font-mono placeholder:font-sans"
        />
        {stored && (
          <Button variant="flat" size="icon" title={clearLabel} aria-label={clearLabel} disabled={disabled} onClick={onClear}>
            <Trash2 />
          </Button>
        )}
      </div>
      {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
    </Field>
  );
}

// ---------- setup checklist ----------

function SetupCard({ view }: { view: AdminDiscordView }) {
  const { t } = useTranslation();
  const { config } = view;
  // Open until the bot is set up and in a server.
  const [open, setOpen] = useState(!config.hasToken || !config.clientId || !view.guilds.length);
  const steps: { done: boolean; text: ReactNode }[] = [
    {
      done: !!config.clientId,
      text: (
        <>
          {t("admin.discordBot.setup.portal")}{" "}
          <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-primary hover:underline">
            {t("admin.discordBot.setup.portalLink")} <ExternalLink className="size-3" />
          </a>
        </>
      ),
    },
    { done: !!config.clientId, text: t("admin.discordBot.setup.appId") },
    { done: config.hasToken, text: t("admin.discordBot.setup.token") },
    { done: config.hasClientSecret, text: t("admin.discordBot.setup.secret") },
    { done: config.enabled && view.guilds.some((g) => g.active), text: t("admin.discordBot.setup.enable") },
  ];

  return (
    <Card variant="flat" className="gap-0 py-0">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg px-4 py-4 text-left outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ListChecks className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block font-heading text-base font-semibold">{t("admin.discordBot.setup.title")}</span>
              <span className="block text-xs text-muted-foreground">{t("admin.discordBot.setup.hint")}</span>
            </span>
            <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ol className="grid gap-3 border-t border-border px-4 py-4">
            {steps.map((s, i) => (
              <Step key={i} n={i + 1} done={s.done}>
                {s.text}
              </Step>
            ))}
            <Step n={steps.length + 1} done={view.activity.ready}>
              {t("admin.discordBot.setup.activity")}
              <div className="mt-2 overflow-hidden rounded-lg ring-1 ring-border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 text-left text-muted-foreground">
                    <tr>
                      <th className="px-2.5 py-1.5 font-bold">{t("admin.discordBot.setup.prefix")}</th>
                      <th className="px-2.5 py-1.5 font-bold">{t("admin.discordBot.setup.target")}</th>
                      <th className="w-0" />
                    </tr>
                  </thead>
                  <tbody>
                    {view.activity.urlMappings.map((m) => (
                      <tr key={m.prefix} className="border-t border-border">
                        <td className="px-2.5 py-1 font-mono">{m.prefix}</td>
                        <td className="max-w-0 px-2.5 py-1 font-mono">
                          <span className="block truncate" title={m.target}>
                            {m.target}
                          </span>
                        </td>
                        <td className="pr-1">
                          <CopyButton value={m.target} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Step>
            <Step n={steps.length + 2} done={view.tts}>
              {t("admin.discordBot.setup.voice")}
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Pill tone={view.tts ? "success" : "warning"}>{view.tts ? t("admin.discordBot.setup.voiceOk") : t("admin.discordBot.setup.voiceMissing")}</Pill>
                {!view.tts && (
                  <Link to="/admin/settings" className="text-xs font-bold text-primary hover:underline">
                    {t("admin.discordBot.setup.toAiSettings")}
                  </Link>
                )}
              </div>
            </Step>
          </ol>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function Step({ n, done, children }: { n: number; done: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums",
          done ? "bg-success text-success-foreground" : "bg-track text-muted-foreground",
        )}
      >
        {done ? <Check className="size-3.5" strokeWidth={3} /> : n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">{children}</div>
    </li>
  );
}

function CopyButton({ value }: { value: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      notify.error(t("common.error"));
    }
  };
  const label = copied ? t("admin.discordBot.setup.copied") : t("admin.discordBot.setup.copy", { value });
  return (
    <Button variant="ghost" size="icon-xs" onClick={copy} title={label} aria-label={label}>
      {copied ? <Check className="text-success-shade dark:text-success" /> : <Copy />}
    </Button>
  );
}

// ---------- Linked Roles ----------

const ROLE_STEPS = ["step1", "step2", "step3", "step4"] as const;

/** Linked Roles: what the bot set up itself, the one redirect URL the owner adds by hand, and how server admins use it. */
function RolesCard({ view }: { view: AdminDiscordView }) {
  const { t } = useTranslation();
  const { roles } = view;
  const checks = [
    { key: "metadata", ok: roles.metadata },
    { key: "verification", ok: roles.verificationUrl === roles.expectedVerificationUrl },
  ];
  return (
    <Card variant="flat">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {t("admin.discordBot.roles.title")}
          <Pill tone={view.oauthReady ? "success" : "warning"}>{t(view.oauthReady ? "admin.discordBot.roles.ready" : "admin.discordBot.roles.notReady")}</Pill>
        </CardTitle>
        <CardDescription>{t("admin.discordBot.roles.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div>
          <ul className="grid gap-1.5">
            {checks.map((c) => (
              <li key={c.key} className="flex items-center gap-2 text-sm font-semibold">
                <span
                  aria-hidden
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full",
                    c.ok ? "bg-success text-success-foreground" : "bg-danger/15 text-danger-shade dark:text-danger",
                  )}
                >
                  {c.ok ? <Check className="size-3" strokeWidth={3} /> : <X className="size-3" strokeWidth={3} />}
                </span>
                {t(`admin.discordBot.roles.${c.key}`)}
                <span className="sr-only">: {t(c.ok ? "admin.discordBot.roles.yes" : "admin.discordBot.roles.no")}</span>
              </li>
            ))}
          </ul>
          {checks.some((c) => !c.ok) && <p className="mt-1.5 text-xs text-muted-foreground">{t("admin.discordBot.roles.auto")}</p>}
        </div>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-muted-foreground">{t("admin.discordBot.roles.redirect")}</p>
            <Pill tone={roles.redirectRegistered ? "success" : "warning"}>
              {t(roles.redirectRegistered ? "admin.discordBot.roles.redirectOk" : "admin.discordBot.roles.redirectMissing")}
            </Pill>
          </div>
          <div className="mt-1.5 flex items-center gap-1 rounded-lg bg-muted/50 py-1 pr-1 pl-2.5 ring-1 ring-border">
            <code className="min-w-0 flex-1 font-mono text-xs break-all">{roles.redirectUri}</code>
            <CopyButton value={roles.redirectUri} />
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">{t("admin.discordBot.roles.redirectHint")}</p>
          {!view.config.hasClientSecret && (
            <p className="mt-1 text-xs font-semibold text-warning-shade dark:text-warning">{t("admin.discordBot.roles.secretMissing")}</p>
          )}
        </div>
        <p className="text-sm font-semibold">{t("admin.discordBot.roles.connected", { count: roles.connected })}</p>
        <div>
          <p className="mb-2 text-xs font-bold text-muted-foreground">{t("admin.discordBot.roles.howTo")}</p>
          <ol className="grid gap-3 text-sm">
            {ROLE_STEPS.map((s, i) => (
              <Step key={s} n={i + 1} done={false}>
                {t(`admin.discordBot.roles.${s}`)}
              </Step>
            ))}
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------- live now ----------

function LiveCard({ view }: { view: AdminDiscordView }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const guildName = (id: string) => view.guilds.find((g) => g.guildId === id)?.name ?? id;
  const { battles, listens } = view.live;

  const act = async (key: string, path: string, done?: string) => {
    setBusy(key);
    try {
      await api.post(path);
      if (done) notify.success(done);
      await qc.invalidateQueries({ queryKey: discordKeys.admin, exact: true });
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card variant="flat" className="gap-0 py-0">
      <CardHeader className="py-4">
        <CardTitle className="flex items-center gap-2">
          <Activity className="size-4 text-muted-foreground" /> {t("admin.discordBot.live.title")}
        </CardTitle>
      </CardHeader>
      {battles.length || listens.length ? (
        <ul className="border-t border-border">
          {battles.map((b) => (
            <li key={b.code} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border px-4 py-3 first:border-t-0">
              <Swords className="size-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-bold">{b.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {guildName(b.guildId)} ·{" "}
                  <Link to={`/battle/${b.code}`} className="font-mono font-bold text-primary hover:underline">
                    {b.code}
                  </Link>{" "}
                  · {t("admin.discordBot.live.players", { count: b.players })}
                </p>
              </div>
              <Pill tone={b.state === "lobby" ? "warning" : b.state === "ended" ? "track" : "success"}>{t(`admin.discordBot.live.state.${b.state}`)}</Pill>
              <span className="flex gap-2">
                {b.state === "lobby" && (
                  <Button size="sm" disabled={!!busy} onClick={() => act(`s-${b.code}`, `/admin/discord/battles/${b.code}/start`)}>
                    {busy === `s-${b.code}` ? <Spinner /> : <Play />} {t("admin.discordBot.live.start")}
                  </Button>
                )}
                {b.state !== "ended" && (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!!busy}
                    onClick={() => act(`x-${b.code}`, `/admin/discord/battles/${b.code}/stop`, t("admin.discordBot.live.stopped"))}
                  >
                    {busy === `x-${b.code}` ? <Spinner /> : <Square />} {t("admin.discordBot.live.stop")}
                  </Button>
                )}
              </span>
            </li>
          ))}
          {listens.map((l) => (
            <li key={l.guildId} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border px-4 py-3 first:border-t-0">
              <Headphones className="size-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-bold">{l.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {guildName(l.guildId)} · {t("admin.discordBot.live.chapter", { n: l.chapter, total: l.chapters })}
                </p>
              </div>
              {l.paused && <Pill tone="warning">{t("admin.discordBot.live.paused")}</Pill>}
              <Button
                size="sm"
                variant="destructive"
                disabled={!!busy}
                onClick={() => act(`l-${l.guildId}`, `/admin/discord/guilds/${l.guildId}/listen/stop`, t("admin.discordBot.live.stopped"))}
              >
                {busy === `l-${l.guildId}` ? <Spinner /> : <Square />} {t("admin.discordBot.live.stop")}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border px-4 py-3 text-muted-foreground">{t("admin.discordBot.live.empty")}</p>
      )}
    </Card>
  );
}

// ---------- stats ----------

function StatsCard({ view }: { view: AdminDiscordView }) {
  const { t, i18n } = useTranslation();
  const days = fillDays(view.stats.perDay);
  const max = Math.max(1, ...days.map((d) => d.n));
  const total = (kind: string, guildId?: string | null) =>
    view.stats.perGuild.filter((r) => r.kind === kind && (guildId === undefined || r.guildId === guildId)).reduce((s, r) => s + r.n, 0);
  const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(i18n.language, { day: "numeric", month: "short" });
  const serverIds = [...new Set(view.stats.perGuild.filter((r) => r.guildId && (SERVER_KINDS as readonly string[]).includes(r.kind)).map((r) => r.guildId!))];
  const guildName = (id: string) => view.guilds.find((g) => g.guildId === id)?.name ?? id;

  return (
    <Card variant="flat">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {t("admin.discordBot.stats.title")}
          <span className="text-xs font-normal text-muted-foreground">{t("admin.discordBot.stats.hint")}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <figure>
          <figcaption className="mb-2 text-xs font-bold text-muted-foreground">{t("admin.discordBot.stats.perDay")}</figcaption>
          <div className="flex h-20 items-end gap-1" role="list">
            {days.map((d) => {
              const label = t("admin.discordBot.stats.day", { day: dayLabel(d.day), count: d.n });
              return (
                <div key={d.day} role="listitem" aria-label={label} title={label} className="flex h-full flex-1 items-end">
                  <div
                    className={cn("w-full rounded-t-[3px]", d.n ? "bg-primary" : "bg-track")}
                    style={{ height: d.n ? `${Math.max(6, (d.n / max) * 100)}%` : "2px" }}
                  />
                </div>
              );
            })}
          </div>
          <div aria-hidden className="mt-1 flex justify-between text-[11px] text-muted-foreground">
            <span>{dayLabel(days[0]!.day)}</span>
            <span>{dayLabel(days[days.length - 1]!.day)}</span>
          </div>
        </figure>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile label={t("admin.discordBot.stats.linked")} value={view.linked} />
          {STAT_KINDS.map((k) => (
            <Tile key={k} label={t(`admin.discordBot.stats.kinds.${k}`)} value={total(k)} />
          ))}
        </dl>
        {serverIds.length > 1 && (
          <div>
            <p className="mb-1 text-xs font-bold text-muted-foreground">{t("admin.discordBot.stats.perServer")}</p>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="text-xs">{t("admin.discordBot.stats.server")}</TableHead>
                  {SERVER_KINDS.map((k) => (
                    <TableHead key={k} className="text-right text-xs whitespace-normal">
                      {t(`admin.discordBot.stats.kinds.${k}`)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {serverIds.map((id) => (
                  <TableRow key={id}>
                    <TableCell className="max-w-40 truncate font-bold">{guildName(id)}</TableCell>
                    {SERVER_KINDS.map((k) => (
                      <TableCell key={k} className="text-right tabular-nums">
                        {total(k, id)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  const { i18n } = useTranslation();
  return (
    <div className="flex flex-col-reverse justify-end rounded-lg bg-background px-3 py-2">
      <dt className="text-[11px] leading-tight font-bold text-muted-foreground">{label}</dt>
      <dd className="font-heading text-lg font-semibold tabular-nums">{value.toLocaleString(i18n.language)}</dd>
    </div>
  );
}

// ---------- log ----------

/** One short line about an event's details (never ids of people). */
function eventDetail(e: DiscordEvent, t: TFunction): string {
  const d = e.detail ?? {};
  const num = (k: string) => (typeof d[k] === "number" ? (d[k] as number) : null);
  const str = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : null);
  const parts: string[] = [];
  switch (e.kind) {
    case "command":
      if (str("name")) parts.push(`/${str("name")}`);
      break;
    case "quiz":
      if (num("correct") !== null && num("max") !== null) parts.push(t("admin.discordBot.log.score", { correct: num("correct"), max: num("max") }));
      if (d.linked === false) parts.push(t("admin.discordBot.log.guest"));
      break;
    case "flashcards":
      if (num("cards") !== null) parts.push(t("admin.discordBot.log.cards", { count: num("cards")! }));
      if (d.linked === false) parts.push(t("admin.discordBot.log.guest"));
      break;
    case "daily_answer":
      if (typeof d.correct === "boolean") parts.push(d.correct ? t("admin.discordBot.log.right") : t("admin.discordBot.log.wrong"));
      break;
    case "battle_start":
      if (str("code")) parts.push(str("code")!);
      if (num("lessons") !== null) parts.push(t("admin.discordBot.log.lessons", { count: num("lessons")! }));
      if (d.voice === true) parts.push(t("admin.discordBot.log.withVoice"));
      break;
    case "battle_end":
      if (str("code")) parts.push(str("code")!);
      if (num("players") !== null) parts.push(t("admin.discordBot.live.players", { count: num("players")! }));
      break;
    case "listen_end":
      parts.push(d.finished === true ? t("admin.discordBot.log.finished") : num("chapter") !== null ? t("admin.discordBot.log.upTo", { n: num("chapter") }) : "");
      break;
    case "guild_join":
      if (str("name")) parts.push(str("name")!);
      break;
  }
  return parts.filter(Boolean).join(" · ");
}

function EventsCard({ view }: { view: AdminDiscordView }) {
  const { t, i18n } = useTranslation();
  const guildName = (id: string | null) => (id ? (view.guilds.find((g) => g.guildId === id)?.name ?? id) : null);
  return (
    <Card variant="flat" className="gap-0 py-0">
      <CardHeader className="py-4">
        <CardTitle>{t("admin.discordBot.log.events")}</CardTitle>
      </CardHeader>
      {view.events.length ? (
        <ul className="max-h-[28rem] overflow-y-auto border-t border-border">
          {view.events.map((e) => {
            const g = view.guilds.find((x) => x.guildId === e.guildId);
            const detail = eventDetail(e, t);
            return (
              <li key={e.id} className="flex items-start gap-3 border-t border-border px-4 py-2.5 first:border-t-0">
                {g ? <GuildIcon guild={g} className="mt-0.5 size-6 rounded-[8px] text-[10px]" /> : <span aria-hidden className="mt-0.5 size-6 shrink-0 rounded-[8px] bg-track" />}
                <div className="min-w-0 flex-1">
                  <p className="font-bold">
                    {t(`admin.discordBot.log.kind.${e.kind}`, { defaultValue: e.kind })}
                    {detail && <span className="font-normal text-muted-foreground"> · {detail}</span>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {guildName(e.guildId) ?? t("admin.discordBot.log.dm")} · {dateTime(e.createdAt, i18n.language)}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="border-t border-border px-4 py-3 text-muted-foreground">{t("admin.discordBot.log.noEvents")}</p>
      )}
    </Card>
  );
}

function ErrorsCard({ view }: { view: AdminDiscordView }) {
  const { t, i18n } = useTranslation();
  return (
    <Card variant="flat" className="gap-0 py-0">
      <CardHeader className="py-4">
        <CardTitle className="flex items-center gap-2">
          {t("admin.discordBot.log.errors")}
          {view.errors.length > 0 && <Pill tone="danger">{view.errors.length}</Pill>}
        </CardTitle>
      </CardHeader>
      {view.errors.length ? (
        <ul className="max-h-[28rem] overflow-y-auto border-t border-border">
          {view.errors.map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex items-start gap-3 border-t border-border px-4 py-2.5 first:border-t-0">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger-shade dark:text-danger" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">
                  <span className="font-bold text-foreground">{e.where}</span> · {dateTime(e.at, i18n.language)}
                </p>
                <p className="font-mono text-xs break-words">{e.message}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border px-4 py-3 text-muted-foreground">
          {t("admin.discordBot.log.noErrors")}
        </p>
      )}
    </Card>
  );
}
