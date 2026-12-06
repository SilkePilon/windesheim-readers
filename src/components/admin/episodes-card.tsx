import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Headphones, MoreVertical, Play, RotateCw, Sparkles, Trash2 } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Notice } from "@/components/notice";
import { AudioPill } from "@/components/admin/status-pill";
import { api, ApiError } from "@/lib/api";
import { errorText } from "@/lib/error-text";
import { notify } from "@/lib/notify";
import type { AudioStatus } from "@/lib/types";

type Episode = { week: number; status: AudioStatus; title: string | null; stale: boolean; durationSec: number; error: string | null; running: boolean };
const episodeBusy = (e: Episode) => e.running || e.status === "pending" || e.status === "generating";

export function EpisodesCard({ readerId, active }: { readerId: string; active: boolean }) {
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "reader", readerId, "episodes"],
    queryFn: () => api.get<Episode[]>(`/admin/readers/${readerId}/episodes`),
    // Poll while an episode is being made, like the structure table's audio column.
    refetchInterval: (q) => (active && q.state.data?.some(episodeBusy) ? 2500 : false),
  });
  const [queueing, setQueueing] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);

  const generateAll = async () => {
    setQueueing(true);
    try {
      const { queued } = await api.post<{ queued: number }>(`/admin/readers/${readerId}/episodes`);
      if (queued) notify.success(t("admin.episodes.queued", { count: queued }));
      else notify.info(t("admin.episodes.nothingToDo"));
      await refetch();
    } catch (e) {
      notify.error(errorText(e, t));
    } finally {
      setQueueing(false);
    }
  };
  const generateOne = async (week: number) => {
    try {
      await api.post(`/admin/readers/${readerId}/episodes/${week}`);
      notify.success(t("admin.episodes.queued", { count: 1 }));
      await refetch();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      notify.error(code === "ALREADY_RUNNING" ? t("admin.episodes.alreadyRunning") : errorText(e, t));
    }
  };
  const remove = async (week: number) => {
    try {
      await api.del(`/admin/readers/${readerId}/episodes/${week}`);
      notify.success(t("admin.episodes.deleted"));
      await refetch();
    } catch (e) {
      notify.error(errorText(e, t));
    }
  };

  const episodes = data ?? [];

  return (
    <Card variant="flat" className="gap-0 py-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="flex items-center gap-2 font-heading text-base font-semibold">
            <Headphones className="size-4 text-primary" aria-hidden /> {t("admin.episodes.heading")}
          </h3>
          <p className="text-xs text-muted-foreground">{t("admin.episodes.hint")}</p>
        </div>
        <Button variant="flat" onClick={generateAll} disabled={queueing || !episodes.length}>
          {queueing ? <Spinner /> : <Sparkles />} {t("admin.episodes.generateAll")}
        </Button>
      </div>
      {isLoading ? (
        <div className="px-4 py-6">
          <Spinner className="mx-auto" />
        </div>
      ) : isError ? (
        <div className="px-4 py-4">
          <Notice variant="flat" tone="danger" title={t("admin.episodes.loadFailed")} />
        </div>
      ) : !episodes.length ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("admin.episodes.none")}</p>
      ) : (
        <Table className="min-w-[520px] table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-20 text-xs font-bold text-muted-foreground">{t("admin.episodes.week")}</TableHead>
              <TableHead className="text-xs font-bold text-muted-foreground">{t("admin.episodes.title")}</TableHead>
              <TableHead className="w-32 text-xs font-bold text-muted-foreground">{t("admin.episodes.status")}</TableHead>
              <TableHead className="w-40" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {episodes.map((e) => {
              const busy = episodeBusy(e);
              const playable = e.durationSec > 0;
              return (
                <TableRow key={e.week}>
                  <TableCell className="font-bold tabular-nums">{e.week}</TableCell>
                  <TableCell className="truncate" title={e.title ?? undefined}>
                    {e.title ?? <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell>
                    <AudioPill
                      audio={{
                        status: busy && e.status !== "generating" ? "pending" : e.status,
                        stale: e.stale,
                        chapters: playable ? 1 : 0,
                        totalMs: e.durationSec * 1000,
                        error: e.error,
                        generatedAt: null,
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {playable && (
                        <Button variant="ghost" size="sm" asChild>
                          <Link to={`/km/luisteren/${readerId}/${e.week}`}>
                            <Play /> {t("admin.episodes.play")}
                          </Link>
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={t("admin.more")}>
                            <MoreVertical />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem disabled={busy} onClick={() => void generateOne(e.week)}>
                            {e.status === "none" ? <Sparkles /> : <RotateCw />}{" "}
                            {e.status === "none" ? t("admin.episodes.generate") : t("admin.episodes.regenerate")}
                          </DropdownMenuItem>
                          {e.status !== "none" && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => setDeleting(e.week)}>
                                <Trash2 /> {t("admin.episodes.delete")}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("admin.episodes.deleteTitle", { week: deleting ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("admin.episodes.deleteText")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting !== null) void remove(deleting);
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
