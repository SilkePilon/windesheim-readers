import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Trans, useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FileDown, ShieldCheck, Trash2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError, parseRetryAfter } from "@/lib/api";
import { notify } from "@/lib/notify";
import { notifyError } from "@/lib/notify-error";
import { resetFeedback } from "@/lib/feedback";
import { cn } from "@/lib/utils";

const ROW =
  "flex min-h-12 w-full items-center gap-3 border-t-2 border-background px-4 py-3 text-left text-sm font-bold outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:opacity-60";

export function PrivacyRow() {
  const { t } = useTranslation();
  return (
    <Link to="/privacy" className={ROW}>
      <ShieldCheck className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">{t("profile.privacyRow")}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

/** Saves GET /api/me/export as a .json file. */
async function downloadExport() {
  const res = await fetch("/api/me/export", { credentials: "include" });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? `HTTP_${res.status}`, data, res.status === 429 ? parseRetryAfter(data, res.headers.get("Retry-After")) : undefined);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "windesheim-readers.json";
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function useExportData() {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: downloadExport,
    onSuccess: () => notify.success(t("profile.exportDone")),
    onError: (e) => notifyError(e, t),
  });
}

export function ExportRow() {
  const { t } = useTranslation();
  const exp = useExportData();
  return (
    <button type="button" className={ROW} disabled={exp.isPending} onClick={() => exp.mutate()}>
      {exp.isPending ? <Spinner className="size-4 shrink-0 text-primary" /> : <FileDown className="size-4 shrink-0 text-primary" />}
      <span className="min-w-0 flex-1">{t("profile.exportRow")}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** "Account verwijderen": a confirmation in which the student types a word, then everything goes. */
export function DeleteAccountRow() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const exp = useExportData();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const word = t("profile.deleteWord");
  const matches = typed.trim().toUpperCase() === word.toUpperCase();
  const remove = useMutation({
    mutationFn: () => api.del("/me", { confirm: "DELETE" }),
    onSuccess: () => {
      setOpen(false);
      resetFeedback();
      qc.clear();
      notify.success(t("profile.deleted"));
      navigate("/login", { replace: true });
    },
    onError: (e) => notifyError(e, t),
  });

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTyped("");
          setOpen(true);
        }}
        // Quiet on purpose: muted until hovered or focused, so it never reads as an everyday action.
        className={cn(ROW, "min-h-[46px] text-[13px] font-semibold text-muted-foreground hover:bg-danger/5 hover:text-danger-shade focus-visible:text-danger-shade dark:hover:text-danger dark:focus-visible:text-danger")}
      >
        <Trash2 className="size-[15px] shrink-0" />
        <span className="min-w-0 flex-1">{t("profile.deleteRow")}</span>
      </button>
      <AlertDialog open={open} onOpenChange={(o) => !remove.isPending && setOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("profile.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("profile.deleteText")}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-sm text-muted-foreground">
            <Trans
              i18nKey="profile.deleteExport"
              components={{
                export: (
                  <button
                    type="button"
                    disabled={exp.isPending}
                    onClick={() => exp.mutate()}
                    className="rounded-sm font-bold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  />
                ),
              }}
            />
          </p>
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (matches && !remove.isPending) remove.mutate();
            }}
          >
            <Label htmlFor="delete-confirm">{t("profile.deleteType", { word })}</Label>
            <Input
              id="delete-confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={remove.isPending}
            />
          </form>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!matches || remove.isPending}
              onClick={(e) => {
                // Stay open until the delete is done.
                e.preventDefault();
                remove.mutate();
              }}
            >
              {remove.isPending && <Spinner />}
              {t("profile.deleteAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
