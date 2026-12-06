/** Pure Kennismeting (KM) rules, shared by server and client. */

export const ACTIVITIES = ["analyseren", "adviseren", "ontwerpen", "realiseren", "manage_control"] as const;
export type Activity = (typeof ACTIVITIES)[number];

export const ACTIVITY_NAME: Record<Activity, string> = {
  analyseren: "Analyseren",
  adviseren: "Adviseren",
  ontwerpen: "Ontwerpen",
  realiseren: "Realiseren",
  manage_control: "Manage & Control",
};

export const ACTIVITY_SHORT: Record<Activity, string> = {
  analyseren: "Ana",
  adviseren: "Adv",
  ontwerpen: "Ont",
  realiseren: "Rea",
  manage_control: "M&C",
};

export type Band = "low" | "mid" | "good" | "great" | "top" | "none";

export const BAND_COLOR: Record<Exclude<Band, "none">, string> = {
  low: "rgb(69,148,211)",
  mid: "rgb(141,204,107)",
  good: "rgb(105,194,115)",
  great: "#45b97c",
  top: "rgb(33,175,132)",
};

/** Colour band by share correct. `none` when nothing was answered. */
export function kmBand(correct: number, answered: number): Band {
  if (answered <= 0) return "none";
  const share = correct / answered;
  if (share >= 1) return "top";
  if (share >= 0.85) return "great";
  if (share >= 0.75) return "good";
  if (share > 0.6) return "mid";
  return "low";
}

/** Only multiple-choice questions with exactly 4 options count in the KM. */
export function isKmQuestion(type: string, data: { type: string; options?: unknown[] }): boolean {
  return type === "mc" && data.type === "mc" && Array.isArray(data.options) && data.options.length === 4;
}

export interface KmLite {
  id: string;
  date: number;
}

/** The earliest KM today or later; otherwise the most recent past one. */
export function pickActiveKm<T extends KmLite>(kms: T[], todayStart: number): T | null {
  let upcoming: T | null = null;
  let past: T | null = null;
  for (const km of kms) {
    if (km.date >= todayStart) {
      if (!upcoming || km.date < upcoming.date) upcoming = km;
    } else if (!past || km.date > past.date) past = km;
  }
  return upcoming ?? past;
}

/** Keys of cells with enough answers and share correct < 0.75, lowest share first. */
export function weakCells(
  cells: { key: string; correct: number; total: number }[],
  minTotal: number,
  limit = 3,
): string[] {
  return cells
    .filter((c) => c.total >= minTotal && c.total > 0 && c.correct / c.total < 0.75)
    .sort((a, b) => a.correct / a.total - b.correct / b.total)
    .slice(0, limit)
    .map((c) => c.key);
}

/** XP multiplier: the first 100 KM answers of a day count fully, later ones 0.1x. */
export function dailyFactor(answeredBefore: number): number {
  return answeredBefore < 100 ? 1 : 0.1;
}

const SUBJECT_CODES: Record<string, string> = {
  infrastructuur: "IN",
  gebruikersinteractie: "GI",
  software: "SO",
  organisatieprocessen: "OP",
  "hardware interfacing": "HI",
};

export function subjectCode(dpdSubject: string): string {
  const name = dpdSubject.trim();
  return SUBJECT_CODES[name.toLowerCase()] ?? name.slice(0, 2).toUpperCase();
}

/** Default DPD subject name for a reader: its course without a trailing "BC<n>", else its title. */
export function defaultDpdSubject(course: string | null, title: string): string {
  const c = course?.replace(/\s*BC\d+\s*$/, "").trim();
  return c || title;
}

export interface KmReader { readerId: string; title: string; subject: string; code: string; questions: number; current: boolean }
/** One reader x activity; activity null = untagged. */
export interface KmCell { readerId: string; activity: Activity | null; total: number; answered: number; correct: number }
export interface DpdKm {
  km: number;
  totals: Record<Activity, { correct: number; total: number } | null>;
  subjects: { subject: string; cells: Record<Activity, { correct: number; total: number } | null> }[];
}
/** GET /km/cards: a flashcard of a kennismeting reader with this user's known state. */
export interface KmCard {
  id: string;
  readerId: string;
  lessonCode: string;
  front: string;
  back: string;
  known: boolean;
}
export interface KmEpisodes {
  readerId: string;
  episodes: { week: number; title: string; durationSec: number; positionMs: number; listenMs: number; done: boolean }[];
}
export interface KmView {
  km: null | { id: string; name: string; date: number; daysTo: number; past: boolean };
  readers: KmReader[];
  cells: KmCell[];
  wrong: number;
  practised: number;
  lastCorrect: number;
  totalQuestions: number;
  weak: { source: "dpd" | "practice"; cells: { readerId: string; activity: Activity; label: string; count: number }[] };
  dpd: null | { fetchedAt: number; kms: DpdKm[] };
  /** The address last used for a DPD import, to prefill the dialog. */
  dpdEmail: string | null;
  dpdImport: boolean;
  summaries: string[];
  episodes: KmEpisodes[];
  resume: null | { readerId: string; week: number };
}
