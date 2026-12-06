import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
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
import { api } from "@/lib/api";
import { notify } from "@/lib/notify";
import { notifyError } from "@/lib/notify-error";
import { qk } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * Under the table: when the scores were fetched, "Opnieuw ophalen" (only while the import
 * is switched on) and "DPD-scores verwijderen" behind a confirmation.
 */
export function DpdFooter({
  fetchedAt,
  onRefetch,
  onDeleted,
  className,
}: {
  fetchedAt: number;
  onRefetch?: () => void;
  onDeleted: () => void;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.del("/km/dpd"),
    onSuccess: async () => {
      setConfirming(false);
      onDeleted();
      notify.success(t("km.dpd.deleted"));
      await queryClient.invalidateQueries({ queryKey: qk.km });
    },
    onError: (e) => notifyError(e, t),
  });
  const when = new Date(fetchedAt).toLocaleString(i18n.language, {
    timeZone: "Europe/Amsterdam",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold text-muted-foreground", className)}>
      <span>{t("km.dpd.fetched", { when })}</span>
      {onRefetch && (
        <Button variant="link" size="sm" className="h-auto p-0 text-xs font-bold" onClick={onRefetch}>
          {t("km.dpd.refetch")}
        </Button>
      )}
      <Button
        variant="link"
        size="sm"
        className="h-auto p-0 text-xs font-bold text-danger-shade dark:text-danger"
        onClick={() => setConfirming(true)}
      >
        {t("km.dpd.delete")}
      </Button>
      <AlertDialog open={confirming} onOpenChange={(o) => !remove.isPending && setConfirming(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("km.dpd.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("km.dpd.deleteConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(e) => {
                // Stay open until the delete is done.
                e.preventDefault();
                remove.mutate();
              }}
            >
              {t("km.dpd.deleteAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
