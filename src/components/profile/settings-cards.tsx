import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useTheme } from "next-themes";
import { Link } from "react-router";
import { Check, ChevronRight, Download, Info, LogOut, Monitor, Moon, Pencil, Sun } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { CharCounter } from "@/components/char-counter";
import { LanguageToggle } from "@/components/language-toggle";
import { InstallDrawer } from "@/components/install-drawer";
import { DeleteAccountRow, ExportRow, PrivacyRow } from "@/components/account-rows";
import { useInstall } from "@/lib/install";
import { LIMITS, nicknameProblem, normalizeNickname } from "@shared/limits";
import type { Me } from "@/lib/types";
import { cn } from "@/lib/utils";

type Patch = (body: Record<string, unknown>) => Promise<void>;

// A tappable row (link or button), as in account-rows.tsx.
const LINK_ROW =
  "flex min-h-12 w-full items-center gap-3 border-t-2 border-background px-4 py-3 text-left text-sm font-bold outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset";

/** A small settings card: a muted heading, then rows divided by the page colour. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="gap-0 py-1.5">
      <h2 className="px-4 pt-2 pb-0.5 text-xs font-extrabold text-muted-foreground">{title}</h2>
      {/* No divider above the first row: the heading separates it. */}
      <div className="[&>*:first-child]:border-t-0">{children}</div>
    </Card>
  );
}

/** A label (with an optional muted hint) and its control. `stacked` puts the control under the label. */
function SettingRow({
  label,
  hint,
  htmlFor,
  stacked,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex border-t-2 border-background px-4 py-2.5 text-sm font-bold",
        stacked ? "flex-col gap-2" : "min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2",
      )}
    >
      <div className="flex min-w-0 flex-col">
        <label htmlFor={htmlFor}>{label}</label>
        {hint && <span className="text-xs leading-snug font-semibold text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function ProfileSettings({ me, patch }: { me: Me; patch: Patch }) {
  const { t } = useTranslation();
  return (
    <SettingsGroup title={t("profile.groupProfile")}>
      <NicknameRow current={me.user.nickname ?? ""} placeholder={me.user.name} onSave={(v) => patch({ nickname: v || null })} />
      <SettingRow label={t("profile.showOnLeaderboard")} hint={t("profile.leaderboardHint")} htmlFor="lb">
        <Switch id="lb" size="lg" checked={me.user.showOnLeaderboard} onCheckedChange={(v) => patch({ showOnLeaderboard: v })} />
      </SettingRow>
    </SettingsGroup>
  );
}

function NicknameRow({ current, placeholder, onSave }: { current: string; placeholder: string; onSave: (v: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(current);
  useEffect(() => setValue(current), [current]);
  // The server's rule (shared/limits.ts), checked as you type.
  const invalid = nicknameProblem(value) !== null;
  const next = normalizeNickname(value);
  const dirty = next !== current;
  const save = () => {
    if (dirty && !invalid) void onSave(next);
  };
  return (
    <SettingRow label={t("profile.nickname")} hint={t("profile.nicknameHint")} htmlFor="nick" stacked>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <span
          className={cn(
            "flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[12px] border-2 border-track bg-background px-3 focus-within:border-primary",
            invalid && "border-danger focus-within:border-danger",
          )}
        >
          <Pencil aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <input
            id="nick"
            value={value}
            maxLength={LIMITS.nickname.max}
            placeholder={placeholder}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? "nick-error" : undefined}
            onChange={(e) => setValue(e.target.value)}
            className={cn(
              "h-full min-w-0 flex-1 bg-transparent text-base font-extrabold outline-none placeholder:text-muted-foreground/60",
              invalid && "text-danger-shade dark:text-danger",
            )}
          />
          <CharCounter value={value} max={LIMITS.nickname.max} />
        </span>
        {dirty && !invalid && (
          <Button type="submit" variant="chunky-success" size="icon" className="size-11 shrink-0 rounded-[12px] [--press:3px]" aria-label={t("common.save")}>
            <Check strokeWidth={3} />
          </Button>
        )}
      </form>
      {invalid && (
        <p id="nick-error" role="alert" className="text-xs font-semibold text-danger-shade dark:text-danger">
          {t("profile.nicknameInvalid")}
        </p>
      )}
    </SettingRow>
  );
}

export function AppSettings({ patch }: { patch: Patch }) {
  const { t } = useTranslation();
  return (
    <SettingsGroup title={t("profile.groupApp")}>
      <SettingRow label={t("profile.language")}>
        <LanguageToggle onChange={(l) => void patch({ locale: l })} />
      </SettingRow>
      <ThemeRow />
      <InstallRow />
    </SettingsGroup>
  );
}

const THEMES = [
  ["light", Sun],
  ["dark", Moon],
  ["system", Monitor],
] as const;

function ThemeRow() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const current = theme ?? "system";
  return (
    <SettingRow label={t("profile.theme")}>
      <div role="group" aria-label={t("profile.theme")} className="inline-flex gap-[3px] rounded-[12px] bg-background p-[3px]">
        {THEMES.map(([value, Icon]) => {
          const on = current === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={on}
              onClick={() => setTheme(value)}
              className={cn(
                "inline-flex min-h-[34px] items-center gap-1.5 rounded-[9px] px-2.5 text-[13px] font-extrabold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                on ? "bg-card text-primary shadow-[0_2px_0_var(--chunky)]" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon aria-hidden className="size-3.5" strokeWidth={2.6} />
              {t(`profile.themes.${value}`)}
            </button>
          );
        })}
      </div>
    </SettingRow>
  );
}

/** "Install app" row: only while install is possible and the app isn't installed yet. */
function InstallRow() {
  const { t } = useTranslation();
  const { platform } = useInstall();
  const [open, setOpen] = useState(false);
  if (platform !== "prompt" && platform !== "ios-safari") return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={LINK_ROW}>
        <Download className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">{t("install.profileRow")}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <InstallDrawer open={open} onOpenChange={setOpen} />
    </>
  );
}

export function InfoSettings() {
  const { t } = useTranslation();
  return (
    <SettingsGroup title={t("profile.groupInfo")}>
      <Link to="/about" className={LINK_ROW}>
        <Info className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">{t("profile.aboutRow")}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
      <PrivacyRow />
    </SettingsGroup>
  );
}

/** Sign out (with the account's email), export, and a deliberately quiet delete row. */
export function AccountCard({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const { t } = useTranslation();
  return (
    <SettingsGroup title={t("profile.account")}>
      <button type="button" onClick={onSignOut} className={LINK_ROW}>
        <LogOut className="size-4 shrink-0 text-primary" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span>{t("nav.signOut")}</span>
          <span className="text-xs font-semibold [overflow-wrap:anywhere] text-muted-foreground">{email}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <ExportRow />
      <DeleteAccountRow />
    </SettingsGroup>
  );
}
