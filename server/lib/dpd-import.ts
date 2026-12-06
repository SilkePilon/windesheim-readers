/**
 * A student's real Kennismeting scores imported from DPD: the client the routes call
 * (replaced in tests, so `bun test` never reaches DPD) and the `dpd_result` storage.
 * The pasted link, its token and DPD's cookie are never stored; only the scores are.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { env } from "../env";
import { fetchDpdResults, requestDpdLink } from "./dpd";
import { devFakeDpd } from "./dpd/dev-fake";
import { ACTIVITIES, type Activity, type DpdKm } from "../../shared/km";

/** The DPD calls the routes make. Tests swap these functions out; DPD_FAKE=1 (dev only) uses the offline fake. */
export const dpdClient = env.dpdFake ? { ...devFakeDpd } : { requestDpdLink, fetchDpdResults };
if (env.dpdFake) console.warn("[dpd] DPD_FAKE=1: DPD is replaced by an offline fake");

/** `dpd_result.subject` of a KM's totals row (DPD's own subjects never look like this). */
const TOTAL = "__total__";

type Cells = DpdKm["totals"];
const emptyCells = (): Cells => ({ analyseren: null, adviseren: null, ontwerpen: null, realiseren: null, manage_control: null });
const isActivity = (a: string): a is Activity => (ACTIVITIES as readonly string[]).includes(a);

/**
 * Replaces all of a user's results in one transaction: one row per non-null cell, totals included.
 * Rows are unique by (km, subject, activity): a DPD subject named like the reserved TOTAL is
 * skipped (it would overwrite the KM's totals), and a subject DPD lists twice in one KM keeps
 * its first cells. Every other cell is stored; nothing else is dropped.
 * Throws on a DB error, whose message lists the scores: callers must not log or return it.
 */
export function saveDpdResults(userId: string, kms: DpdKm[], fetchedAt: Date) {
  const rows: (typeof schema.dpdResult.$inferInsert)[] = [];
  const seen = new Set<string>();
  const add = (km: number, missed: boolean, subject: string, cells: Cells) => {
    for (const activity of ACTIVITIES) {
      const c = cells[activity];
      const key = JSON.stringify([km, subject, activity]);
      if (!c || seen.has(key)) continue;
      seen.add(key);
      rows.push({ userId, km, subject, activity, correct: c.correct, total: c.total, missed, fetchedAt });
    }
  };
  for (const k of kms) {
    add(k.km, k.missed, TOTAL, k.totals);
    for (const s of k.subjects) if (s.subject !== TOTAL) add(k.km, k.missed, s.subject, s.cells);
  }
  db.transaction((tx) => {
    tx.delete(schema.dpdResult).where(eq(schema.dpdResult.userId, userId)).run();
    if (rows.length) tx.insert(schema.dpdResult).values(rows).run();
  });
}

/** The user's stored results, by KM number, subjects alphabetical; null when there are none. */
export function loadDpdResults(userId: string): { fetchedAt: number; kms: DpdKm[] } | null {
  const rows = db.select().from(schema.dpdResult).where(eq(schema.dpdResult.userId, userId)).all();
  if (!rows.length) return null;
  const kms = new Map<number, { missed: boolean; totals: Cells; subjects: Map<string, Cells> }>();
  let fetchedAt = 0;
  for (const r of rows) {
    if (!isActivity(r.activity)) continue;
    fetchedAt = Math.max(fetchedAt, r.fetchedAt.getTime());
    let k = kms.get(r.km);
    if (!k) kms.set(r.km, (k = { missed: false, totals: emptyCells(), subjects: new Map() }));
    if (r.missed) k.missed = true;
    let cells = k.totals;
    if (r.subject !== TOTAL) {
      cells = k.subjects.get(r.subject) ?? emptyCells();
      k.subjects.set(r.subject, cells);
    }
    cells[r.activity] = { correct: r.correct, total: r.total };
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const bySubject = (a: string, b: string) => cmp(a.trim().toLowerCase(), b.trim().toLowerCase()) || cmp(a, b);
  return {
    fetchedAt,
    kms: [...kms.entries()]
      .sort(([a], [b]) => a - b)
      .map(([km, k]) => ({
        km,
        missed: k.missed,
        totals: k.totals,
        subjects: [...k.subjects.entries()]
          .sort(([a], [b]) => bySubject(a, b))
          .map(([subject, cells]) => ({ subject, cells })),
      })),
  };
}

/** Deletes the user's results and the DPD address. Throws on a DB error (callers must not log it). */
export function clearDpd(userId: string) {
  db.transaction((tx) => {
    tx.delete(schema.dpdResult).where(eq(schema.dpdResult.userId, userId)).run();
    tx.update(schema.user).set({ dpdEmail: null }).where(eq(schema.user.id, userId)).run();
  });
}
