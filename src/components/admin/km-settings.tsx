import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, CalendarCheck, Pencil, Plus, Trash2 } from "lucide-react";
import { notify } from "@/lib/notify";
import { api } from "@/lib/api";
import { errorText } from "@/lib/error-text";
import { amsterdamDayKey, amsterdamMidnight, formatKmDate } from "@/lib/km-date";
import { defaultDpdSubject } from "@shared/km";
import type { AdminReader } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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

interface KmReader {
  readerId: string;
  title: string;
  questions: 20 | 40;
  position: number;
  dpdSubject: string;
}
interface Km {
  id: string;
  name: string;
  date: number;
  dpdNumber: number | null;
  active: boolean;
  readers: KmReader[];
}
interface KmList {
  kms: Km[];
  dpdImport: boolean;
}
interface Row {
  readerId: string;
  title: string;
  checked: boolean;
  questions: 20 | 40;
  subject: string;
}

const KEY = ["admin", "kennismetingen"];

/** The trailing number of a name ("Kennismeting 2" -> 2), if it is a valid DPD number. */
function trailingNumber(name: string): string {
  const n = /(\d+)\s*$/.exec(name)?.[1];
  return n && Number(n) >= 1 && Number(n) <= 50 ? String(Number(n)) : "";
}

/** Rows for the dialog: the KM's readers in order, then the other published readers. */
function buildRows(km: Km | null, readers: AdminReader[]): Row[] {
  const rows: Row[] = (km?.readers ?? []).map((r) => ({ readerId: r.readerId, title: r.title, checked: true, questions: r.questions, subject: r.dpdSubject }));
  const used = new Set(rows.map((r) => r.readerId));
  for (const r of readers) {
    if (r.published && !used.has(r.id)) rows.push({ readerId: r.id, title: r.title, checked: false, questions: 20, subject: defaultDpdSubject(r.course, r.title) });
  }
  return rows;
}

function KmDialog({ km, readers, onClose }: { km: Km | null; readers: AdminReader[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState(km?.name ?? "");
  const [date, setDate] = useState(km ? amsterdamDayKey(km.date) : "");
  // The DPD number follows the name's trailing number until typed by hand.
  const [dpd, setDpd] = useState(km?.dpdNumber != null ? String(km.dpdNumber) : "");
  const [dpdTouched, setDpdTouched] = useState(!!km);
  const [rows, setRows] = useState(() => buildRows(km, readers));

  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const move = (i: number, d: -1 | 1) =>
    setRows((rs) => {
      const next = [...rs];
      [next[i], next[i + d]] = [next[i + d]!, next[i]!];
      return next;
    });

  const picked = rows.filter((r) => r.checked);
  const max = Math.max(0, ...picked.map((r) => r.questions));
  const readersError = !picked.length ? "admin.km.needReader" : picked.filter((r) => r.questions === max).length !== 1 ? "admin.km.needOne40" : null;
  const dpdNum = dpd.trim() ? Number(dpd) : null;
  const dpdValid = dpdNum === null || (Number.isInteger(dpdNum) && dpdNum >= 1 && dpdNum <= 50);
  const valid = name.trim().length > 0 && !!date && dpdValid && !readersError && picked.every((r) => r.subject.trim());

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        date: amsterdamMidnight(date),
        dpdNumber: dpdNum,
        readers: picked.map((r) => ({ readerId: r.readerId, questions: r.questions, dpdSubject: r.subject.trim() })),
      };
      return km ? api.patch(`/admin/kennismetingen/${km.id}`, body) : api.post("/admin/kennismetingen", body);
    },
    onSuccess: () => {
      notify.success(t("admin.km.saved"));
      void qc.invalidateQueries({ queryKey: KEY });
      onClose();
    },
    onError: (e) => notify.error(errorText(e, t)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{km ? t("admin.km.edit") : t("admin.km.new")}</DialogTitle>
            <DialogDescription>{t("admin.km.readersHint")}</DialogDescription>
          </DialogHeader>
          <FieldGroup className="my-6 gap-4">
            <Field className="gap-1.5">
              <FieldLabel htmlFor="km-name">{t("admin.km.name")}</FieldLabel>
              <Input
                id="km-name"
                value={name}
                maxLength={80}
                placeholder={t("admin.km.namePlaceholder")}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!dpdTouched) setDpd(trailingNumber(e.target.value));
                }}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field className="gap-1.5">
                <FieldLabel htmlFor="km-date">{t("admin.km.date")}</FieldLabel>
                <Input id="km-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field className="gap-1.5" data-invalid={!dpdValid || undefined}>
                <FieldLabel htmlFor="km-dpd">{t("admin.km.dpdNumber")}</FieldLabel>
                <Input
                  id="km-dpd"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={50}
                  value={dpd}
                  aria-invalid={!dpdValid}
                  onChange={(e) => {
                    setDpd(e.target.value);
                    setDpdTouched(true);
                  }}
                />
              </Field>
            </div>

            <div className="grid gap-2">
              <span className="text-sm font-medium">{t("admin.km.readers")}</span>
              {!rows.length && <p className="text-sm text-muted-foreground">{t("admin.km.noReaders")}</p>}
              <ul className="grid gap-2">
                {rows.map((r, i) => (
                  <li key={r.readerId} data-checked={r.checked} className="grid gap-2 rounded-xl border p-3 data-[checked=false]:opacity-70">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={r.checked}
                        onChange={(e) => patch(i, { checked: e.target.checked })}
                        aria-label={t("admin.km.useReader", { title: r.title })}
                        className="size-4 shrink-0 accent-primary"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{r.title}</span>
                      <Button type="button" variant="flat" size="icon-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("admin.km.moveUp")} title={t("admin.km.moveUp")}>
                        <ArrowUp />
                      </Button>
                      <Button type="button" variant="flat" size="icon-sm" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={t("admin.km.moveDown")} title={t("admin.km.moveDown")}>
                        <ArrowDown />
                      </Button>
                    </div>
                    {r.checked && (
                      <div className="flex flex-wrap items-center gap-2 pl-6">
                        <ToggleGroup
                          type="single"
                          variant="outline"
                          spacing={2}
                          value={String(r.questions)}
                          onValueChange={(v) => v && patch(i, { questions: v === "40" ? 40 : 20 })}
                          aria-label={t("admin.km.questions")}
                        >
                          {["20", "40"].map((n) => (
                            <ToggleGroupItem key={n} value={n} className="tabular-nums data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
                              {n}
                            </ToggleGroupItem>
                          ))}
                        </ToggleGroup>
                        <Input
                          value={r.subject}
                          maxLength={80}
                          aria-label={t("admin.km.subject")}
                          placeholder={t("admin.km.subject")}
                          onChange={(e) => patch(i, { subject: e.target.value })}
                          className="min-w-40 flex-1"
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {readersError && <FieldError>{t(readersError)}</FieldError>}
            </div>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="flat" onClick={onClose} disabled={save.isPending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="chunky" disabled={!valid || save.isPending}>
              {save.isPending && <Spinner />} {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Admin settings section: schedule kennismetingen (KM) and toggle the DPD import. */
export function KmSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<KmList>("/admin/kennismetingen") });
  const readers = useQuery({ queryKey: ["admin", "readers"], queryFn: () => api.get<AdminReader[]>("/admin/readers") });
  // `undefined`: closed; `null`: new; a KM: editing it.
  const [editing, setEditing] = useState<Km | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<Km | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/admin/kennismetingen/${id}`),
    onSuccess: () => notify.success(t("admin.km.deleted")),
    onError: (e) => notify.error(errorText(e, t)),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const setImport = useMutation({
    mutationFn: (dpdImport: boolean) => api.put("/admin/kennismetingen/settings", { dpdImport }),
    onMutate: (dpdImport) => qc.setQueryData<KmList>(KEY, (d) => d && { ...d, dpdImport }),
    onError: (e) => notify.error(errorText(e, t)),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });

  return (
    <Card variant="flat" className="mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarCheck className="size-4 text-muted-foreground" /> {t("admin.km.title")}
        </CardTitle>
        <CardDescription className="text-xs">{t("admin.km.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {data?.kms.map((km) => (
          <Card key={km.id} variant="flat" className="gap-2 p-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h4 className="min-w-0 font-heading text-sm font-semibold break-words">{km.name}</h4>
              {km.active && <Badge>{t("admin.km.active")}</Badge>}
              <span className="text-xs text-muted-foreground">{formatKmDate(km.date)}</span>
              <div className="ml-auto flex gap-2">
                <Button variant="flat" size="sm" onClick={() => setEditing(km)}>
                  <Pencil /> {t("common.edit")}
                </Button>
                <Button variant="flat" size="icon-sm" onClick={() => setDeleting(km)} aria-label={t("common.delete")} title={t("common.delete")}>
                  <Trash2 />
                </Button>
              </div>
            </div>
            <ul className="flex flex-wrap gap-1.5 text-xs">
              {km.readers.map((r) => (
                <li key={r.readerId} className="rounded-full bg-track px-2.5 py-1 font-medium">
                  {r.title}
                  {r.questions === 40 && <span className="ml-1.5 font-bold tabular-nums">40</span>}
                </li>
              ))}
            </ul>
          </Card>
        ))}
        {data && !data.kms.length && <p className="text-sm text-muted-foreground">{t("admin.km.empty")}</p>}
        <div>
          <Button variant="flat" onClick={() => setEditing(null)} disabled={!readers.data}>
            <Plus /> {t("admin.km.add")}
          </Button>
        </div>
        {data && (
          <Field orientation="horizontal" className="items-center gap-3 border-t pt-4">
            <Switch id="km-dpd-import" checked={data.dpdImport} onCheckedChange={(v) => setImport.mutate(v)} />
            <div className="grid gap-0.5">
              <FieldLabel htmlFor="km-dpd-import">{t("admin.km.dpdImport")}</FieldLabel>
              <FieldDescription className="text-xs">{t("admin.km.dpdImportHint")}</FieldDescription>
            </div>
          </Field>
        )}
      </CardContent>

      {editing !== undefined && readers.data && <KmDialog key={editing?.id ?? "new"} km={editing} readers={readers.data} onClose={() => setEditing(undefined)} />}

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("admin.km.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("admin.km.deleteConfirm", { name: deleting?.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) remove.mutate(deleting.id);
                setDeleting(null);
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
