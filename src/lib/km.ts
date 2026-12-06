import { useCallback } from "react";
import { useNavigate } from "react-router";
import { storageGet, storageSet } from "@/lib/storage";
import type { KmCell, KmPracticeBody } from "@/lib/types";

/** "practice": check every answer right away; "test": results only at the end. */
export type KmMode = "practice" | "test";
export const KM_MODE_KEY = "wr.km.mode";

export function readKmMode(): KmMode {
  return storageGet(KM_MODE_KEY) === "test" ? "test" : "practice";
}

export function saveKmMode(mode: KmMode) {
  storageSet(KM_MODE_KEY, mode);
}

/**
 * Opens the KM quiz (`/km/oefenen`), which asks the server for this round's questions.
 * `replace` swaps the current entry (a new round started from the results screen).
 */
export function useStartPractice() {
  const navigate = useNavigate();
  return useCallback(
    (body: KmPracticeBody, opts?: { replace?: boolean }) => navigate("/km/oefenen", { state: { body }, replace: opts?.replace }),
    [navigate],
  );
}

/** The countdown key under `km.countdown.` and its count. */
export function kmCountdown(daysTo: number): { key: "today" | "days" | "past"; count?: number } {
  if (daysTo < 0) return { key: "past" };
  if (daysTo === 0) return { key: "today" };
  return { key: "days", count: daysTo };
}

/** "maandag 7 december" for a KM date (ms at 00:00 Amsterdam). */
export function formatKmDay(ms: number, lang: string) {
  return new Date(ms).toLocaleDateString(lang, { timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long" });
}

/** Sum of total / answered / correct over cells (Totaal of a row, or of the whole KM). */
export function sumCells(cells: Pick<KmCell, "total" | "answered" | "correct">[]) {
  let total = 0, answered = 0, correct = 0;
  for (const c of cells) {
    total += c.total;
    answered += c.answered;
    correct += c.correct;
  }
  return { total, answered, correct };
}
