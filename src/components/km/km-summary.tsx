import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { FileText } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Markdown } from "@/components/markdown";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useKm } from "@/lib/queries";
import { cn } from "@/lib/utils";

export interface ExamSummary {
  markdown: string;
  generatedAt: number;
}

const chip = (on: boolean) =>
  cn(
    "inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-extrabold whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    on ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent",
  );

export const examSummaryKey = (readerId: string) => ["reader", readerId, "exam-summary"] as const;

/** The student's exam summary of one reader (404 = none). */
export function useExamSummary(readerId: string, enabled = true) {
  return useQuery({
    queryKey: examSummaryKey(readerId),
    queryFn: () => api.get<ExamSummary>(`/readers/${readerId}/exam-summary`),
    enabled,
    retry: false,
  });
}

/** The Samenvatting tab: reader chips (current subject first) and that reader's exam summary. */
export function KmSummary() {
  const { t, i18n } = useTranslation();
  const { data } = useKm();
  const [picked, setPicked] = useState("");
  const readerId = picked || data?.readers.find((r) => r.current)?.readerId || data?.readers[0]?.readerId || "";
  const has = !!data && data.summaries.includes(readerId);
  const summary = useExamSummary(readerId, has);
  if (!data) return null;

  const readers = [...data.readers.filter((r) => r.current), ...data.readers.filter((r) => !r.current)];
  const date = summary.data
    ? new Date(summary.data.generatedAt).toLocaleDateString(i18n.language, { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", year: "numeric" })
    : "";

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div role="group" aria-label={t("km.summary.filterLabel")} className="-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0">
        <div className="flex w-max gap-2">
          {readers.map((r) => (
            <button key={r.readerId} type="button" aria-pressed={readerId === r.readerId} className={chip(readerId === r.readerId)} onClick={() => setPicked(r.readerId)}>
              <span lang="nl" className="sm:hidden">{r.code}</span>
              <span lang="nl" className="hidden sm:inline">{r.subject}</span>
            </button>
          ))}
        </div>
      </div>

      {summary.isError && !(summary.error instanceof ApiError && summary.error.status === 404) ? (
        <Card className="items-center gap-3 px-6 py-10 text-center">
          <h2 className="font-heading text-lg font-semibold text-balance">{t("km.summary.loadFailed")}</h2>
          <Button variant="chunky" onClick={() => void summary.refetch()} disabled={summary.isFetching}>
            {summary.isFetching && <Spinner />} {t("common.retry")}
          </Button>
        </Card>
      ) : !has || summary.isError ? (
        <Card className="items-center gap-3 px-6 py-10 text-center">
          <div className="grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
            <FileText className="size-7" aria-hidden />
          </div>
          <h2 className="font-heading text-lg font-semibold text-balance">{t("km.summary.none")}</h2>
          <p className="max-w-sm text-sm font-semibold text-balance text-muted-foreground">{t("km.summary.noneHint")}</p>
        </Card>
      ) : summary.data ? (
        <Card className="min-w-0 gap-3 px-4 py-5 sm:px-6">
          <p className="text-xs font-semibold text-muted-foreground">{t("km.summary.updated", { date })}</p>
          <Markdown className="min-w-0 break-words">{summary.data.markdown}</Markdown>
        </Card>
      ) : (
        <Skeleton className="h-64 w-full rounded-[26px]" />
      )}
    </div>
  );
}
