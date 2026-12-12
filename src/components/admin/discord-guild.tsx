import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronDown, ExternalLink, Headphones, MessageSquareText, Swords } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Notice } from "@/components/notice";
import { Pill } from "@/components/admin/status-pill";
import { api, ApiError } from "@/lib/api";
import { errorText } from "@/lib/error-text";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";
import {
  discordKeys,
  type AdminDiscordGuild,
  type AdminDiscordView,
  type DiscordGuildSettings,
  type GuildChannels,
  type ListenSourceOption,
} from "@/lib/discord";
import { COUNT_MAX, COUNT_MIN, DISCORD_DEFAULT_SECONDS, QUESTION_SECONDS } from "@shared/battle";

const OFF = "__off";
const NONE = "__none";
const ALL = "__all";

/** Friendly text for the bot's admin error codes; falls back to the usual request errors. */
export function discordErrorText(e: unknown, t: TFunction) {
  if (e instanceof ApiError) {
    // START_FAILED carries the bot's own (localized) reason.
    if (e.code === "START_FAILED" && typeof e.data.message === "string" && e.data.message.trim()) return e.data.message;
    const known = t(`admin.discordBot.errors.${e.code}`, { defaultValue: "" });
    if (known) return known;
  }
  return errorText(e, t);
}

export function GuildIcon({ guild, className }: { guild: Pick<AdminDiscordGuild, "name" | "icon">; className?: string }) {
  const initials = guild.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0])
    .join("")
    .toUpperCase();
  return guild.icon ? (
    <img src={guild.icon} alt="" className={cn("size-9 shrink-0 rounded-[12px] bg-track object-cover", className)} />
  ) : (
    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-[12px] bg-track font-heading text-xs font-semibold text-muted-foreground", className)}>
      {initials}
    </span>
  );
}

/** One server in the list: a header row that opens its settings and the "start something" forms. */
export function GuildItem({
  guild,
  view,
  online,
  defaultOpen = false,
}: {
  guild: AdminDiscordGuild;
  view: AdminDiscordView;
  online: boolean;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="border-t border-border first:border-t-0">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <GuildIcon guild={guild} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold">{guild.name}</span>
            {guild.members !== null && <span className="block text-xs text-muted-foreground">{t("admin.discordBot.guilds.members", { count: guild.members })}</span>}
          </span>
          <Pill tone={guild.active ? "success" : "track"}>{guild.active ? t("admin.discordBot.guilds.active") : t("admin.discordBot.guilds.left")}</Pill>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        {open && (
          <div className="grid gap-6 border-t border-border bg-background/60 px-4 py-4 lg:grid-cols-2">
            <GuildSettingsForm guild={guild} view={view} online={online} />
            <StartPanel guild={guild} view={view} online={online} />
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function useChannels(guildId: string, enabled: boolean) {
  return useQuery({
    queryKey: discordKeys.channels(guildId),
    queryFn: () => api.get<GuildChannels>(`/admin/discord/guilds/${guildId}/channels`),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

function GuildSettingsForm({ guild, view, online }: { guild: AdminDiscordGuild; view: AdminDiscordView; online: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Partial<DiscordGuildSettings>>({});
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const live = online && guild.active;
  const channels = useChannels(guild.guildId, live);
  const saved = guild.settings;
  const value: DiscordGuildSettings = { ...saved, ...draft };
  const set = (patch: Partial<DiscordGuildSettings>) => setDraft((d) => ({ ...d, ...patch }));

  // Only fields that differ from what is saved go to the server.
  const changed = Object.fromEntries(
    (Object.keys(draft) as (keyof DiscordGuildSettings)[])
      .filter((k) => (k === "readerIds" ? !sameIds(value.readerIds, saved.readerIds) : value[k] !== saved[k]))
      .map((k) => [k, value[k]]),
  ) as Partial<DiscordGuildSettings>;
  const dirty = Object.keys(changed).length > 0;

  const save = async () => {
    setSaving(true);
    try {
      const settings = await api.put<DiscordGuildSettings>(`/admin/discord/guilds/${guild.guildId}`, changed);
      qc.setQueryData<AdminDiscordView>(discordKeys.admin, (v) =>
        v ? { ...v, guilds: v.guilds.map((g) => (g.guildId === guild.guildId ? { ...g, settings } : g)) } : v,
      );
      setDraft({});
      notify.success(t("common.saved"));
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setSaving(false);
    }
  };

  const postDaily = async () => {
    setPosting(true);
    try {
      await api.post(`/admin/discord/guilds/${guild.guildId}/daily`);
      notify.success(t("admin.discordBot.guilds.dailyPosted"));
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setPosting(false);
    }
  };

  const text = channels.data?.text ?? [];
  const unknownDaily = !!value.dailyChannelId && !!channels.data && !text.some((c) => c.id === value.dailyChannelId);
  const id = (k: string) => `${guild.guildId}-${k}`;

  return (
    <section aria-labelledby={id("settings")} className="min-w-0">
      <h3 id={id("settings")} className="mb-3 font-heading text-base font-semibold">
        {t("admin.discordBot.guilds.settings")}
      </h3>
      <FieldGroup className="gap-5">
        <Field className="gap-1.5">
          <FieldLabel>{t("admin.discordBot.guilds.readers")}</FieldLabel>
          {view.readers.length ? (
            <div className="grid max-h-56 gap-0.5 overflow-y-auto rounded-lg bg-card p-1.5 ring-1 ring-border">
              {view.readers.map((r) => {
                const checked = value.readerIds.includes(r.id);
                return (
                  <label key={r.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/60">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(c) => set({ readerIds: c ? [...value.readerIds, r.id] : value.readerIds.filter((x) => x !== r.id) })}
                    />
                    <span className="min-w-0 truncate">{r.title}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="text-muted-foreground">{t("admin.discordBot.guilds.noReaders")}</p>
          )}
          <FieldDescription className="text-xs">{t("admin.discordBot.guilds.readersHint")}</FieldDescription>
        </Field>

        <Field className="gap-1.5">
          <FieldLabel htmlFor={id("daily")}>{t("admin.discordBot.guilds.daily")}</FieldLabel>
          <div className="flex gap-2">
            <Select
              value={value.dailyChannelId ?? OFF}
              onValueChange={(v) => set({ dailyChannelId: v === OFF ? null : v })}
              disabled={!channels.data}
            >
              <SelectTrigger id={id("daily")} className="min-w-0 flex-1" aria-label={t("admin.discordBot.guilds.dailyChannel")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={OFF}>{t("admin.discordBot.guilds.dailyOff")}</SelectItem>
                {text.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    # {c.name}
                  </SelectItem>
                ))}
                {/* A saved channel the bot can't see (offline, deleted): keep it selectable as is. */}
                {value.dailyChannelId && (!channels.data || unknownDaily) && (
                  <SelectItem value={value.dailyChannelId}>{t("admin.discordBot.guilds.unknownChannel")}</SelectItem>
                )}
              </SelectContent>
            </Select>
            <Select value={String(value.dailyHour)} onValueChange={(v) => set({ dailyHour: Number(v) })} disabled={!value.dailyChannelId}>
              <SelectTrigger className="w-24 tabular-nums" aria-label={t("admin.discordBot.guilds.dailyHour")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: 24 }, (_, h) => (
                  <SelectItem key={h} value={String(h)} className="tabular-nums">
                    {String(h).padStart(2, "0")}:00
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <FieldDescription className="text-xs">
            {!live ? t("admin.discordBot.guilds.channelsOffline") : t("admin.discordBot.guilds.dailyHourHint")}
          </FieldDescription>
        </Field>

        <Field className="gap-1.5">
          <FieldLabel htmlFor={id("locale")}>{t("admin.discordBot.guilds.locale")}</FieldLabel>
          <Select value={value.locale} onValueChange={(v) => set({ locale: v as "nl" | "en" })}>
            <SelectTrigger id={id("locale")} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="nl">Nederlands</SelectItem>
              <SelectItem value="en">English</SelectItem>
            </SelectContent>
          </Select>
          <FieldDescription className="text-xs">{t("admin.discordBot.guilds.localeHint")}</FieldDescription>
        </Field>

        <div className="grid gap-3">
          <SwitchRow id={id("voice")} label={t("admin.discordBot.guilds.voice")} hint={t("admin.discordBot.guilds.voiceHint")} checked={value.voice} onChange={(v) => set({ voice: v })} />
          <SwitchRow
            id={id("speak")}
            label={t("admin.discordBot.guilds.speak")}
            hint={view.tts ? t("admin.discordBot.guilds.speakHint") : t("admin.discordBot.guilds.speakNoTts")}
            checked={value.speak}
            disabled={!value.voice}
            onChange={(v) => set({ speak: v })}
          />
          <SwitchRow
            id={id("checkpoints")}
            label={t("admin.discordBot.guilds.checkpoints")}
            hint={t("admin.discordBot.guilds.checkpointsHint")}
            checked={value.checkpoints}
            onChange={(v) => set({ checkpoints: v })}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {dirty && (
            <>
              <Button disabled={saving} onClick={save}>
                {saving && <Spinner />} {t("common.save")}
              </Button>
              <Button variant="ghost" disabled={saving} onClick={() => setDraft({})}>
                {t("common.cancel")}
              </Button>
            </>
          )}
          <Button variant="flat" className="ml-auto" disabled={!live || posting || !saved.dailyChannelId} onClick={postDaily}>
            {posting ? <Spinner /> : <MessageSquareText />} {t("admin.discordBot.guilds.postDaily")}
          </Button>
        </div>
      </FieldGroup>
    </section>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <label htmlFor={id} className={cn("min-w-0", disabled && "opacity-60")}>
        <span className="block font-bold">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </label>
      <Switch id={id} checked={checked && !disabled} disabled={disabled} onCheckedChange={onChange} className="mt-0.5" />
    </div>
  );
}

function StartPanel({ guild, view, online }: { guild: AdminDiscordGuild; view: AdminDiscordView; online: boolean }) {
  const { t } = useTranslation();
  const live = online && guild.active;
  const channels = useChannels(guild.guildId, live);
  return (
    <section aria-labelledby={`${guild.guildId}-start`} className="min-w-0">
      <h3 id={`${guild.guildId}-start`} className="mb-3 font-heading text-base font-semibold">
        {t("admin.discordBot.start.title")}
      </h3>
      {!live && <Notice variant="flat" tone="info" className="mb-4" title={t("admin.discordBot.start.offline")} />}
      <Tabs defaultValue="battle">
        <TabsList className="w-full">
          <TabsTrigger value="battle">
            <Swords /> {t("admin.discordBot.start.battle")}
          </TabsTrigger>
          <TabsTrigger value="listen">
            <Headphones /> {t("admin.discordBot.start.listen")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="battle" className="pt-3">
          <BattleForm guild={guild} view={view} channels={channels.data} disabled={!live} />
        </TabsContent>
        <TabsContent value="listen" className="pt-3">
          <ListenForm guild={guild} channels={channels.data} disabled={!live} />
        </TabsContent>
      </Tabs>
    </section>
  );
}

function BattleForm({ guild, view, channels, disabled }: { guild: AdminDiscordGuild; view: AdminDiscordView; channels?: GuildChannels; disabled: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [textChannelId, setText] = useState("");
  const [voiceChannelId, setVoice] = useState(NONE);
  const [readerId, setReader] = useState(ALL);
  const [count, setCount] = useState("10");
  const [seconds, setSeconds] = useState(String(DISCORD_DEFAULT_SECONDS));
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState<string | null>(null);
  const n = Number(count);
  const countOk = Number.isInteger(n) && n >= COUNT_MIN && n <= COUNT_MAX;
  const scope = guild.settings.readerIds.length ? view.readers.filter((r) => guild.settings.readerIds.includes(r.id)) : view.readers;
  const voiceOff = !guild.settings.voice;
  const id = (k: string) => `${guild.guildId}-battle-${k}`;

  const start = async () => {
    setBusy(true);
    setStarted(null);
    try {
      const res = await api.post<{ code: string }>(`/admin/discord/guilds/${guild.guildId}/battle`, {
        textChannelId,
        voiceChannelId: voiceChannelId === NONE || voiceOff ? null : voiceChannelId,
        readerId: readerId === ALL ? undefined : readerId,
        count: n,
        seconds: Number(seconds),
      });
      setStarted(res.code);
      notify.success(t("admin.discordBot.start.battleStarted"));
      void qc.invalidateQueries({ queryKey: discordKeys.admin, exact: true });
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FieldGroup className="gap-4">
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id("text")}>{t("admin.discordBot.start.textChannel")}</FieldLabel>
        <Select value={textChannelId} onValueChange={setText} disabled={disabled || !channels}>
          <SelectTrigger id={id("text")} className="w-full">
            <SelectValue placeholder={t("admin.discordBot.start.pickChannel")} />
          </SelectTrigger>
          <SelectContent>
            {channels?.text.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                # {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id("voice")}>{t("admin.discordBot.start.voiceChannel")}</FieldLabel>
        <Select value={voiceOff ? NONE : voiceChannelId} onValueChange={setVoice} disabled={disabled || !channels || voiceOff}>
          <SelectTrigger id={id("voice")} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t("admin.discordBot.start.voiceNone")}</SelectItem>
            {channels?.voice.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                🔊 {c.name}
                {c.members > 0 && <span className="text-muted-foreground"> · {t("admin.discordBot.start.voiceMembers", { count: c.members })}</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription className="text-xs">{voiceOff ? t("admin.discordBot.start.voiceOff") : t("admin.discordBot.start.voiceBattleHint")}</FieldDescription>
      </Field>
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id("reader")}>{t("admin.discordBot.start.reader")}</FieldLabel>
        <Select value={readerId} onValueChange={setReader} disabled={disabled}>
          <SelectTrigger id={id("reader")} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("admin.discordBot.start.readerAll")}</SelectItem>
            {scope.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="flex flex-wrap gap-4">
        <Field className="w-28 gap-1.5" data-invalid={!countOk || undefined}>
          <FieldLabel htmlFor={id("count")}>{t("admin.discordBot.start.count")}</FieldLabel>
          <Input
            id={id("count")}
            type="number"
            inputMode="numeric"
            min={COUNT_MIN}
            max={COUNT_MAX}
            value={count}
            disabled={disabled}
            aria-invalid={!countOk || undefined}
            onChange={(e) => setCount(e.target.value)}
            className="tabular-nums"
          />
          <FieldDescription className="text-xs tabular-nums">
            {COUNT_MIN}–{COUNT_MAX}
          </FieldDescription>
        </Field>
        <Field className="w-auto gap-1.5">
          <FieldLabel id={id("seconds")}>{t("admin.discordBot.start.seconds")}</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            value={seconds}
            onValueChange={(v) => v && setSeconds(v)}
            disabled={disabled}
            aria-labelledby={id("seconds")}
          >
            {QUESTION_SECONDS.map((s) => (
              <ToggleGroupItem key={s} value={String(s)} className="px-3 tabular-nums">
                {s}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={disabled || busy || !textChannelId || !countOk} onClick={start}>
          {busy ? <Spinner /> : <Swords />} {t("admin.discordBot.start.startBattle")}
        </Button>
        {started && (
          <Pill tone="success" dot={false} className="h-8 gap-2 pr-1">
            <span className="font-mono tracking-wider">{t("admin.discordBot.start.code", { code: started })}</span>
            <Button asChild variant="ghost" size="xs">
              <Link to={`/battle/${started}`}>
                {t("admin.discordBot.start.open")} <ExternalLink />
              </Link>
            </Button>
          </Pill>
        )}
      </div>
    </FieldGroup>
  );
}

function ListenForm({ guild, channels, disabled }: { guild: AdminDiscordGuild; channels?: GuildChannels; disabled: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [voiceChannelId, setVoice] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const sources = useQuery({
    queryKey: discordKeys.sources(guild.guildId),
    queryFn: () => api.get<ListenSourceOption[]>(`/admin/discord/guilds/${guild.guildId}/sources`),
    staleTime: 60_000,
  });
  const voiceOff = !guild.settings.voice;
  const off = disabled || voiceOff;
  const id = (k: string) => `${guild.guildId}-listen-${k}`;

  const start = async () => {
    setBusy(true);
    try {
      await api.post(`/admin/discord/guilds/${guild.guildId}/listen`, { voiceChannelId, source });
      notify.success(t("admin.discordBot.start.listenStarted"));
      void qc.invalidateQueries({ queryKey: discordKeys.admin, exact: true });
    } catch (e) {
      notify.error(discordErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FieldGroup className="gap-4">
      {voiceOff && <p className="text-muted-foreground">{t("admin.discordBot.start.voiceOff")}</p>}
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id("voice")}>{t("admin.discordBot.start.voiceChannel")}</FieldLabel>
        <Select value={voiceChannelId} onValueChange={setVoice} disabled={off || !channels}>
          <SelectTrigger id={id("voice")} className="w-full">
            <SelectValue placeholder={t("admin.discordBot.start.pickVoice")} />
          </SelectTrigger>
          <SelectContent>
            {channels?.voice.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                🔊 {c.name}
                {c.members > 0 && <span className="text-muted-foreground"> · {t("admin.discordBot.start.voiceMembers", { count: c.members })}</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id("source")}>{t("admin.discordBot.start.source")}</FieldLabel>
        {sources.data && !sources.data.length ? (
          <p className="text-muted-foreground">{t("admin.discordBot.start.noSources")}</p>
        ) : (
          <Select value={source} onValueChange={setSource} disabled={off || !sources.data}>
            <SelectTrigger id={id("source")} className="w-full">
              <SelectValue placeholder={t("admin.discordBot.start.pickSource")} />
            </SelectTrigger>
            <SelectContent>
              {sources.data?.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      <div>
        <Button disabled={off || busy || !voiceChannelId || !source} onClick={start}>
          {busy ? <Spinner /> : <Headphones />} {t("admin.discordBot.start.startListen")}
        </Button>
      </div>
    </FieldGroup>
  );
}
