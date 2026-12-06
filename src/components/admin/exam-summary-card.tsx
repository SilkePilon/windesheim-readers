import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { FileText } from "lucide-react";
import { notify } from "@/lib/notify";
import { api, ApiError } from "@/lib/api";
import { errorText } from "@/lib/error-text";
import { qk } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Markdown } from "@/components/markdown";
import { Pill, type PillTone } from "@/components/admin/status-pill";
import { examSummaryKey, useExamSummary } from "@/components/km/km-summary";

interface SummaryStatus {
  status: "generating" | "ready" | "error";
  error: string | null;
  generatedAt: number | null;
  stale: boolean;
}

const TONE: Record<"none" | SummaryStatus["status"], PillTone> = { none: "track", generating: "busy", ready: "success", error: "danger" };

/** The reader's exam summary (Samenvatting tab of the KM): status, (re)generate, error, preview. Polls while a job runs. */
export function ExamSummaryCard({ readerId }: { readerId: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const key = ["admin", "reader", readerId, "summary"];
  const { data, isSuccess, isError } = useQuery({
    queryKey: key,
    queryFn: () => api.get<SummaryStatus | null>(`/admin/readers/${readerId}/summary`),
    refetchInterval: (q) => (q.state.data?.status === "generating" ? 3000 : false),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: examSummaryKey(readerId) });
    void qc.invalidateQueries({ queryKey: qk.km });
  };
  const start = useMutation({
    mutationFn: () => api.post(`/admin/readers/${readerId}/summary`),
    onSuccess: () => notify.success(t("admin.examSummary.started")),
    onError: (e) => {
      // Already running (409): just pick the job up.
      if (!(e instanceof ApiError && e.status === 409)) notify.error(errorText(e, t));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const status = data?.status ?? "none";
  const generating = status === "generating";
  const ready = status === "ready" || (status === "error" && !!data?.generatedAt);
  // A finished run changes what students see: refresh their copy once it leaves "generating".
  const prev = useRef(status);
  useEffect(() => {
    if (prev.current === "generating" && status !== "generating") refresh();
    prev.current = status;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  const preview = useExamSummary(readerId, open && ready);

  if (!isSuccess)
    return isError ? (
      <Card variant="flat" className="p-4">
        <p className="text-sm text-danger-shade dark:text-danger">{t("admin.examSummary.loadFailed")}</p>
      </Card>
    ) : null;
  const busy = generating || start.isPending;
  const date = data?.generatedAt
    ? new Date(data.generatedAt).toLocaleDateString(i18n.language, { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", year: "numeric" })
    : "";

  return (
    <Card variant="flat" className="gap-3 p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-60 flex-1 items-start gap-3">
          <FileText className="mt-1 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h3 className="font-heading text-base font-semibold">{t("admin.examSummary.title")}</h3>
            <p className="text-xs text-muted-foreground">{t("admin.examSummary.hint")}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Pill tone={TONE[status]} spin={generating}>
                {t(`admin.examSummary.${status}`)}
              </Pill>
              {data?.stale && !generating && (
                <Pill tone="warning" title={t("admin.examSummary.staleHint")}>
                  {t("admin.examSummary.stale")}
                </Pill>
              )}
              {date && <span className="text-xs text-muted-foreground">{t("admin.examSummary.updated", { date })}</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {ready && (
            <Button variant="flat" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? t("admin.examSummary.hidePreview") : t("admin.examSummary.preview")}
            </Button>
          )}
          <Button variant="flat" disabled={busy} onClick={() => start.mutate()}>
            {busy && <Spinner />} {busy ? t("admin.examSummary.running") : ready ? t("admin.examSummary.regenerate") : t("admin.examSummary.generate")}
          </Button>
        </div>
      </div>
      {data?.error && !generating && <p className="text-sm break-all text-danger-shade dark:text-danger">{data.error}</p>}
      {open && ready && (
        <div className="min-w-0 rounded-xl border-2 border-accent p-4 dark:border-secondary">
          {preview.data ? (
            <Markdown className="min-w-0 break-words">{preview.data.markdown}</Markdown>
          ) : preview.isError ? (
            <p className="text-sm text-muted-foreground">{t("admin.examSummary.previewFailed")}</p>
          ) : (
            <Spinner />
          )}
        </div>
      )}
    </Card>
  );
}
