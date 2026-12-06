import { useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { MailCheck, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { dpdDialogReducer, dpdPrefill, initialDpdDialog, isDpdEmail, normalizeDpdEmail, type DpdDialogState } from "@/lib/dpd";
import { formatWait } from "@/lib/error-text";
import { notify } from "@/lib/notify";
import { qk, useMe } from "@/lib/queries";

/**
 * "Koppel DPD" (flow A): step 1 asks DPD to mail a sign-in link, step 2 takes the pasted
 * link and imports the scores. The link lives only in this form's state: it is sent once
 * with a plain request (not a mutation, whose variables the query cache would keep), the
 * field is cleared on submit, and it never reaches the URL, storage or a log.
 */
export function DpdDialog({
  open,
  onOpenChange,
  dpdEmail,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dpdEmail: string | null;
  onImported: () => void;
}) {
  // Close requests (X, Esc, overlay) are ignored while a request is in flight.
  const busyRef = useRef(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !(busyRef.current && !o) && onOpenChange(o)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-[22px] p-5 sm:max-w-md">
        {/* Inside the content, so every open starts fresh on step 1. */}
        <DpdForm dpdEmail={dpdEmail} busyRef={busyRef} onDone={() => {
            onOpenChange(false);
            onImported();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function DpdForm({ dpdEmail, busyRef, onDone }: { dpdEmail: string | null; busyRef: { current: boolean }; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const [state, dispatch] = useReducer(dpdDialogReducer, initialDpdDialog);
  const [email, setEmail] = useState(() => dpdPrefill(dpdEmail, me?.user.email));
  const [link, setLink] = useState("");

  const send = async (path: string, body: unknown) => {
    busyRef.current = true;
    dispatch({ type: "submit" });
    try {
      await api.post(path, body);
      return true;
    } catch (e) {
      dispatch({ type: "failed", error: e });
      return false;
    } finally {
      busyRef.current = false;
    }
  };

  const requestLink = async () => {
    const address = normalizeDpdEmail(email);
    if (!isDpdEmail(address)) return dispatch({ type: "invalidEmail" });
    if (await send("/km/dpd/request", { email: address })) dispatch({ type: "sent", email: address });
  };

  const importScores = async () => {
    const pasted = link.trim();
    if (!pasted) return;
    setLink("");
    if (!(await send("/km/dpd/import", { link: pasted }))) return;
    await queryClient.invalidateQueries({ queryKey: qk.km });
    notify.success(t("km.dpd.imported"));
    onDone();
  };

  const error = state.error && <ErrorLine id="dpd-error" error={state.error} />;

  if (state.step === "email")
    return (
      <form
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!state.busy) void requestLink();
        }}
      >
        <DialogHeader className="pr-6">
          <DialogTitle className="font-heading text-xl font-semibold">{t("km.dpd.dialog.title")}</DialogTitle>
          <DialogDescription className="font-semibold">{t("km.dpd.dialog.intro")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <label htmlFor="dpd-email" className="text-sm font-bold">
            {t("km.dpd.dialog.email")}
          </label>
          <Input
            id="dpd-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            className="h-11 rounded-[14px] px-3 text-base"
            value={email}
            maxLength={254}
            aria-invalid={state.error?.kind === "invalidEmail" || undefined}
            aria-describedby={state.error ? "dpd-email-hint dpd-error" : "dpd-email-hint"}
            onChange={(e) => setEmail(e.target.value)}
          />
          <p id="dpd-email-hint" className="text-xs font-semibold text-muted-foreground">
            {t("km.dpd.dialog.emailHint")}
          </p>
        </div>
        {error}
        <div className="grid gap-2">
          <Button type="submit" variant="chunky" size="xl" disabled={state.busy || !email.trim()}>
            {state.busy && <Spinner />}
            {t("km.dpd.dialog.send")}
          </Button>
          <Button type="button" variant="link" className="font-bold" disabled={state.busy} onClick={() => dispatch({ type: "skip" })}>
            {t("km.dpd.dialog.haveLink")}
          </Button>
        </div>
      </form>
    );

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!state.busy) void importScores();
      }}
    >
      <DialogHeader className="pr-6">
        <span aria-hidden className="mb-1 grid size-12 place-items-center rounded-[14px] bg-secondary text-primary">
          <MailCheck className="size-6" strokeWidth={2.25} />
        </span>
        <DialogTitle className="font-heading text-xl font-semibold">{t("km.dpd.dialog.linkTitle")}</DialogTitle>
        <DialogDescription className="font-semibold">
          {state.sentTo && <>{t("km.dpd.dialog.sentTo", { email: state.sentTo })} </>}
          {t("km.dpd.dialog.instructions")}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor="dpd-link" className="text-sm font-bold">
          {t("km.dpd.dialog.linkLabel")}
        </label>
        <Textarea
          id="dpd-link"
          rows={3}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="min-h-20 resize-none rounded-[14px] px-3 py-2.5 font-mono text-sm break-all md:text-sm"
          placeholder={t("km.dpd.dialog.linkPlaceholder")}
          value={link}
          maxLength={4000}
          aria-invalid={(state.error && state.error.kind !== "rateLimited") || undefined}
          aria-describedby={state.error ? "dpd-error" : undefined}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </div>
      {error}
      <div className="grid gap-2">
        <Button type="submit" variant="chunky" size="xl" disabled={state.busy || !link.trim()}>
          {state.busy && <Spinner />}
          {t("km.dpd.dialog.fetch")}
        </Button>
        <p className="flex items-start gap-1.5 text-xs font-semibold text-muted-foreground">
          <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0" strokeWidth={2.5} />
          {t("km.dpd.dialog.privacy")}
        </p>
        <Button type="button" variant="link" className="font-bold" disabled={state.busy} onClick={() => {
            setLink("");
            dispatch({ type: "back" });
          }}
        >
          {/* Without a mail sent here ("Ik heb al een link"), going back is how to request one. */}
          {t(state.sentTo ? "km.dpd.dialog.back" : "km.dpd.dialog.requestNew")}
        </Button>
      </div>
    </form>
  );
}

function ErrorLine({ id, error }: { id: string; error: NonNullable<DpdDialogState["error"]> }) {
  const { t } = useTranslation();
  const text =
    error.kind === "rateLimited" && error.retryAfter
      ? t("km.dpd.errors.rateLimitedFor", { time: formatWait(error.retryAfter, t) })
      : t(`km.dpd.errors.${error.kind}`);
  return (
    <p id={id} role="alert" className="rounded-[12px] bg-danger/10 px-3 py-2 text-sm font-bold text-danger-shade dark:text-danger">
      {text}
    </p>
  );
}
