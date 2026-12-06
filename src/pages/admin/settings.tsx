import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { notify } from "@/lib/notify";
import { ExternalLink, Gauge, KeyRound, Trash2, TriangleAlert, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { PageSpinner } from "@/components/page";
import { Notice } from "@/components/notice";
import { Pill } from "@/components/admin/status-pill";
import { SaveBar } from "@/components/admin/save-bar";
import { KmSettings } from "@/components/admin/km-settings";
import { ModelCombobox, keyFingerprint, useModels } from "@/components/admin/model-combobox";
import { VoiceCard, sameVoice, type VoiceError } from "@/components/admin/voice-card";
import { api, ApiError } from "@/lib/api";
import { errorText } from "@/lib/error-text";
import type { AiFeature, AiSettings, KeyValidation, ModelChoice, ProviderId, VoiceChoice } from "@/lib/types";

const AI_FEATURES: AiFeature[] = ["tutor", "explain", "grade"];
/** Same bound as the server (server/lib/ai-quota.ts AI_DAILY_LIMIT_MAX). */
const DAILY_LIMIT_MAX = 1000;
import { LIMITS } from "@shared/limits";

const PROVIDERS: { id: ProviderId; name: string; url: string }[] = [
  {
    id: "google",
    name: "Google Gemini",
    url: "https://aistudio.google.com/apikey",
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    url: "https://console.anthropic.com/settings/keys",
  },
  { id: "openai", name: "OpenAI", url: "https://platform.openai.com/api-keys" },
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/keys" },
];
const providerName = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)!.name;

type Role = "generation" | "fast";
type Keys = Partial<Record<ProviderId, string>>;
type TestResult = { ok: boolean; reply?: string; ms?: number; error?: string };

const SETTINGS_KEY = ["admin", "ai"];
/** Validate query for a provider: the typed key if given, else the saved/.env key. */
const validateQuery = (provider: ProviderId, apiKey?: string) => ({
  queryKey: ["admin", "ai", "validate", provider, apiKey ? keyFingerprint(apiKey) : "saved"],
  queryFn: () => api.post<KeyValidation>("/admin/settings/ai/validate", { provider, apiKey }),
  staleTime: 5 * 60_000,
  retry: false,
  refetchOnWindowFocus: false,
});
const sameChoice = (a: ModelChoice, b: ModelChoice) => a.provider === b.provider && a.model === b.model;

function RoleCard({
  role,
  value,
  onChange,
  defaults,
  typedKey,
  checkedKey,
}: {
  role: Role;
  value: ModelChoice;
  onChange: (v: ModelChoice) => void;
  defaults: AiSettings["defaults"];
  /** The key typed for this provider right now (sent with Test). */
  typedKey?: string;
  /** The typed key after the validation debounce (used for the model list). */
  checkedKey?: string;
}) {
  const { t } = useTranslation();
  const [test, setTest] = useState<{
    for: ModelChoice;
    result: TestResult;
  } | null>(null);
  const [testing, setTesting] = useState(false);
  const { data: models } = useModels(value.provider, checkedKey);
  const info = models?.find((m) => m.id === value.model);
  // Only a result for the current choice is shown; changing provider or model hides it.
  const result = test && sameChoice(test.for, value) ? test.result : null;

  const runTest = async () => {
    const choice = value;
    setTesting(true);
    setTest(null);
    try {
      const r = await api.post<TestResult>("/admin/settings/ai/test", {
        ...choice,
        apiKey: typedKey || undefined,
      });
      setTest({ for: choice, result: r });
    } catch (e) {
      setTest({
        for: choice,
        result: {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        },
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card variant="flat">
      <CardHeader>
        <CardTitle>{t(`admin.ai.${role}`)}</CardTitle>
        <CardDescription className="text-xs">{t(`admin.ai.${role}Hint`)}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor={`${role}-provider`}>{t("admin.ai.provider")}</FieldLabel>
            <Select
              value={value.provider}
              onValueChange={(p) =>
                onChange({
                  provider: p as ProviderId,
                  model: defaults[p as ProviderId],
                })
              }
            >
              <SelectTrigger id={`${role}-provider`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROVIDERS.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${role}-model`}>{t("admin.ai.model")}</FieldLabel>
            <ModelCombobox
              id={`${role}-model`}
              provider={value.provider}
              apiKey={checkedKey}
              value={value.model}
              onChange={(model) => onChange({ ...value, model })}
            />
            {role === "generation" && info?.structuredOutput === false && (
              <p className="flex items-start gap-1.5 text-xs text-warning-shade dark:text-warning">
                <TriangleAlert className="mt-px size-3.5 shrink-0" />
                <span>{t("admin.ai.noStructured")}</span>
              </p>
            )}
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="flat" disabled={testing || !value.model} onClick={runTest}>
              {testing ? <Spinner /> : <Zap />} {t("admin.ai.test")}
            </Button>
            {result?.ok && <Pill tone="success">{t("admin.ai.testOk", { ms: result.ms })}</Pill>}
          </div>
          {result && !result.ok && (
            <Notice
              variant="flat"
              title={t("admin.ai.testFail")}
              description={
                <span title={result.error} className="line-clamp-4">
                  {result.error}
                </span>
              }
            />
          )}
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

export default function AdminSettingsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api.get<AiSettings>("/admin/settings/ai"),
  });
  // Unsaved edits: role choices only exist here once changed; typed keys until saved.
  const [draft, setDraft] = useState<Partial<Record<Role, ModelChoice>>>({});
  const [voiceDraft, setVoiceDraft] = useState<VoiceChoice | null>(null);
  const [voiceError, setVoiceError] = useState<VoiceError | null>(null);
  // Daily AI limits as typed (strings, so a field can be empty while editing).
  const [limitDraft, setLimitDraft] = useState<Partial<Record<AiFeature, string>>>({});
  const [typed, setTyped] = useState<Keys>({});
  const [checked, setChecked] = useState<Keys>({});
  const [saving, setSaving] = useState(false);
  const [confirmInvalid, setConfirmInvalid] = useState<ProviderId[] | null>(null);

  // Typed keys are validated 600ms after the last keystroke.
  useEffect(() => {
    const h = setTimeout(() => setChecked(typed), 600);
    return () => clearTimeout(h);
  }, [typed]);

  const key = (p: ProviderId) => typed[p]?.trim() ?? "";
  const checkedKey = (p: ProviderId) => checked[p]?.trim() || undefined;

  // One free list call per provider: the typed key if any, else the saved/.env key.
  const validations = useQueries({
    queries: PROVIDERS.map((p) => {
      const k = checkedKey(p.id);
      const saved = data?.keys[p.id];
      return { ...validateQuery(p.id, k), enabled: !!k || !!saved?.stored || !!saved?.env };
    }),
  });

  const current = (role: Role) => draft[role] ?? data![role];
  const rolesDirty = !!data && (["generation", "fast"] as const).some((r) => draft[r] && !sameChoice(draft[r]!, data[r]));
  const keysDirty = PROVIDERS.some((p) => key(p.id) !== "");
  const voice = voiceDraft ?? data?.voice;
  const voiceDirty = !!data && !!voiceDraft && !sameVoice(voiceDraft, data.voice);
  const limitValid = (f: AiFeature) => {
    const v = limitDraft[f];
    if (v === undefined) return true;
    const n = Number(v);
    return v.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= DAILY_LIMIT_MAX;
  };
  const limitsValid = AI_FEATURES.every(limitValid);
  const changedLimits = Object.fromEntries(
    AI_FEATURES.filter((f) => data && limitDraft[f] !== undefined && limitValid(f) && Number(limitDraft[f]) !== data[`${f}DailyLimit`]).map((f) => [
      `${f}DailyLimit`,
      Number(limitDraft[f]),
    ]),
  ) as Partial<Pick<AiSettings, "tutorDailyLimit" | "explainDailyLimit" | "gradeDailyLimit">>;
  const limitDirty = Object.keys(changedLimits).length > 0 || !limitsValid;
  const dirty = rolesDirty || keysDirty || voiceDirty || limitDirty;

  // Guard unsaved edits on in-app navigation and reload, like the structure editor.
  const leaving = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);

  if (isLoading || !data) return <PageSpinner />;

  const put = async (body: {
    generation?: ModelChoice;
    fast?: ModelChoice;
    voice?: VoiceChoice;
    keys?: Partial<Record<ProviderId, string | null>>;
    tutorDailyLimit?: number;
    explainDailyLimit?: number;
    gradeDailyLimit?: number;
  }) => {
    const res = await api.put<AiSettings>("/admin/settings/ai", body);
    qc.setQueryData(SETTINGS_KEY, res);
    // Saved keys changed: re-check them and reload model lists that used the saved key.
    // Queries for typed keys are left alone (the typed keys are cleared after a save).
    void qc.invalidateQueries({
      predicate: (q) => q.queryKey[0] === "admin" && q.queryKey[1] === "ai" && q.queryKey[4] === "saved",
    });
  };

  const validationFor = (p: ProviderId) => validations[PROVIDERS.findIndex((x) => x.id === p)];

  const save = async (force = false) => {
    const keys: Partial<Record<ProviderId, string>> = {};
    for (const p of PROVIDERS) if (key(p.id)) keys[p.id] = key(p.id);
    if (!limitsValid) return notify.error(t("admin.ai.dailyLimitInvalid"));
    setSaving(true);
    try {
      if (!force) {
        // Every typed key gets a settled validation first, also when Save is clicked
        // inside the debounce or while a check is in flight (fetchQuery reuses those).
        // Keys the provider rejected need a confirmation; network errors don't block.
        const results = await Promise.all(
          PROVIDERS.filter((p) => keys[p.id]).map(async (p) => {
            const v = await qc.fetchQuery(validateQuery(p.id, keys[p.id])).catch(() => null);
            return v && !v.ok && v.invalid ? p.id : null;
          }),
        );
        const invalid = results.filter((p): p is ProviderId => p !== null);
        if (invalid.length) {
          setChecked(typed);
          setConfirmInvalid(invalid);
          return;
        }
      }
      await put({
        generation: current("generation"),
        fast: current("fast"),
        // Only a changed voice is sent, so an untouched default stays "unset" (and follows the keys).
        voice: voiceDirty && voice ? { ...voice, instructions: voice.instructions?.trim() || undefined } : undefined,
        keys: Object.keys(keys).length ? keys : undefined,
        ...changedLimits,
      });
      setDraft({});
      setLimitDraft({});
      setVoiceDraft(null);
      setVoiceError(null);
      setTyped({});
      setChecked({});
      notify.success(t("common.saved"));
    } catch (e) {
      if (e instanceof ApiError && e.code === "INVALID_VOICE") {
        const message = typeof e.data.message === "string" ? e.data.message : e.code;
        setVoiceError({ message, validVoices: Array.isArray(e.data.validVoices) ? (e.data.validVoices as string[]) : undefined });
        notify.error(t("admin.ai.voiceInvalid"), { description: message });
      } else notify.error(errorText(e, t));
    } finally {
      setSaving(false);
    }
  };

  const removeKey = async (p: ProviderId) => {
    try {
      await put({ keys: { [p]: null } });
      notify.success(t("common.saved"));
    } catch (e) {
      notify.error(errorText(e, t));
    }
  };

  const reset = () => {
    setDraft({});
    setVoiceDraft(null);
    setVoiceError(null);
    setLimitDraft({});
    setTyped({});
    setChecked({});
  };

  const keyPill = (p: ProviderId) => {
    const saved = data.keys[p];
    const v = validationFor(p);
    if (key(p)) {
      if (checkedKey(p) !== key(p) || v.isFetching || !v.data)
        return (
          <Pill tone="busy" spin>
            {t("admin.ai.validating")}
          </Pill>
        );
      if (v.data.ok) return <Pill tone="success">{t("admin.ai.keyValid", { count: v.data.modelCount })}</Pill>;
      if (v.data.invalid) return <Pill tone="danger">{t("admin.ai.keyInvalid")}</Pill>;
      return (
        <Pill tone="warning" title={v.data.error} className="max-w-48 sm:max-w-64">
          <span className="truncate">{v.data.error}</span>
        </Pill>
      );
    }
    if (!saved.stored && !saved.env) return <Pill tone="track">{t("admin.ai.keyMissing")}</Pill>;
    if (v.data && !v.data.ok && v.data.invalid) return <Pill tone="danger">{t("admin.ai.keyInvalid")}</Pill>;
    return <Pill tone="success">{saved.stored ? t("admin.ai.keySet") : t("admin.ai.keyEnv")}</Pill>;
  };

  return (
    <>
      <p className="mb-4 text-muted-foreground">{t("admin.ai.intro")}</p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          {(["generation", "fast"] as const).map((role) => {
            const value = current(role);
            return (
              <RoleCard
                key={role}
                role={role}
                value={value}
                onChange={(v) => setDraft((d) => ({ ...d, [role]: v }))}
                defaults={data.defaults}
                typedKey={key(value.provider) || undefined}
                checkedKey={checkedKey(value.provider)}
              />
            );
          })}
          {voice && (
            <VoiceCard
              value={voice}
              onChange={(v) => {
                setVoiceDraft(v);
                setVoiceError(null);
              }}
              defaults={data.voiceDefaults}
              error={voiceError}
              typedKey={key(voice.provider) || undefined}
              checkedKey={checkedKey(voice.provider)}
            />
          )}
        </div>

        <div className="grid gap-4">
        <Card variant="flat">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-muted-foreground" /> {t("admin.ai.keys")}
            </CardTitle>
            <CardDescription className="text-xs">{t("admin.ai.keysHint")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {PROVIDERS.map((p) => {
              const saved = data.keys[p.id];
              return (
                <Field key={p.id} className="gap-1.5">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="flex shrink-0 items-center gap-1.5">
                      <FieldLabel htmlFor={`key-${p.id}`}>{p.name}</FieldLabel>
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                        aria-label={`${p.name}: API key`}
                        title={`${p.name}: API key`}
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    </span>
                    {keyPill(p.id)}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      id={`key-${p.id}`}
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={saved.stored ? "••••••••••••" : t("admin.ai.keyPlaceholder")}
                      value={typed[p.id] ?? ""}
                      maxLength={LIMITS.apiKey.max}
                      disabled={saving}
                      onChange={(e) => setTyped((s) => ({ ...s, [p.id]: e.target.value }))}
                      className="font-mono placeholder:font-sans"
                    />
                    {saved.stored && (
                      <Button variant="flat" size="icon" title={t("admin.ai.removeKey")} aria-label={t("admin.ai.removeKey")} onClick={() => removeKey(p.id)}>
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </Field>
              );
            })}
          </CardContent>
        </Card>

        <Card variant="flat">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Gauge className="size-4 text-muted-foreground" /> {t("admin.ai.limits")}
            </CardTitle>
            <CardDescription className="text-xs">{t("admin.ai.limitsHint")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4">
              {AI_FEATURES.map((f) => (
                <Field key={f} className="gap-1.5" data-invalid={!limitValid(f) || undefined}>
                  <FieldLabel htmlFor={`limit-${f}`}>{t(`admin.ai.dailyLimit.${f}`)}</FieldLabel>
                  <div>
                    <Input
                      id={`limit-${f}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={DAILY_LIMIT_MAX}
                      step={1}
                      value={limitDraft[f] ?? String(data[`${f}DailyLimit`])}
                      disabled={saving}
                      aria-invalid={!limitValid(f)}
                      onChange={(e) => setLimitDraft((d) => ({ ...d, [f]: e.target.value }))}
                      className="w-32 tabular-nums"
                    />
                  </div>
                  {!limitValid(f) && <FieldError>{t("admin.ai.dailyLimitInvalid")}</FieldError>}
                </Field>
              ))}
              <FieldDescription className="text-xs">{t("admin.ai.dailyLimitsHint")}</FieldDescription>
            </div>
          </CardContent>
        </Card>
        </div>
      </div>

      <KmSettings />

      {/* Room for the save bar so it never covers the last card. */}
      {dirty && <div aria-hidden className="h-24" />}
      <SaveBar dirty={dirty} saving={saving} onSave={() => save()} onReset={reset} />

      <AlertDialog open={!!confirmInvalid} onOpenChange={(o) => !o && setConfirmInvalid(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("admin.ai.saveInvalidTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("admin.ai.saveInvalidConfirm", {
                providers: confirmInvalid?.map(providerName).join(", "),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmInvalid(null);
                void save(true);
              }}
            >
              {t("admin.ai.saveAnyway")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={blocker.state === "blocked"} onOpenChange={(o) => !o && blocker.reset?.()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("admin.leaveTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("admin.ai.leaveText")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>{t("admin.leaveStay")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                leaving.current = true;
                blocker.proceed?.();
              }}
            >
              {t("admin.leaveDiscard")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
