import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Tags } from "lucide-react";
import { notify } from "@/lib/notify";
import { api, ApiError } from "@/lib/api";
import { errorText } from "@/lib/error-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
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

interface TagStatus {
  tagged: number;
  total: number;
  running: boolean;
  error: string | null;
}

/** HBO-i activity tagging of a reader's questions (needed for the KM). Polls while a job runs. */
export function TagQuestionsCard({ readerId }: { readerId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [confirmAll, setConfirmAll] = useState(false);
  const key = ["admin", "reader", readerId, "tags"];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api.get<TagStatus>(`/admin/readers/${readerId}/tags`),
    refetchInterval: (q) => (q.state.data?.running ? 3000 : false),
  });
  const start = useMutation({
    mutationFn: (all: boolean) => api.post(`/admin/readers/${readerId}/tags`, { all }),
    onSuccess: () => notify.success(t("admin.tags.started")),
    onError: (e) => {
      // Already running (409): just pick the job up.
      if (!(e instanceof ApiError && e.status === 409)) notify.error(errorText(e, t));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  if (!data) return null;
  const busy = data.running || start.isPending;
  const pct = data.total ? Math.round((data.tagged / data.total) * 100) : 0;

  return (
    <Card variant="flat" className="mt-4 gap-3 p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-60 flex-1 items-start gap-3">
          <Tags className="mt-1 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
          <h3 className="font-heading text-base font-semibold tabular-nums">
            {t("admin.tags.count", { tagged: data.tagged, total: data.total })}
          </h3>
          <p className="text-xs text-muted-foreground">{t("admin.tags.hint")}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="flat" disabled={busy || data.tagged >= data.total} onClick={() => start.mutate(false)}>
            {busy && <Spinner />} {busy ? t("admin.tags.running") : t("admin.tags.tagRest")}
          </Button>
          <Button variant="flat" disabled={busy || !data.total} onClick={() => setConfirmAll(true)}>
            {t("admin.tags.retagAll")}
          </Button>
        </div>
      </div>
      <Progress value={pct} aria-label={t("admin.tags.count", { tagged: data.tagged, total: data.total })} />
      {data.error && !busy && <p className="text-sm break-all text-danger-shade dark:text-danger">{data.error}</p>}

      <AlertDialog open={confirmAll} onOpenChange={setConfirmAll}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("admin.tags.retagTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("admin.tags.retagConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmAll(false);
                start.mutate(true);
              }}
            >
              {t("admin.tags.retagAll")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
