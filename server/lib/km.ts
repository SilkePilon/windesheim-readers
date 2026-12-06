import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { shuffle } from "./answers";
import { episodeTotalMs, LISTENED_SHARE } from "./visibility";
import { daysBetween, dayKey, startOfDay } from "./time";
import { loadDpdResults } from "./dpd-import";
import {
  ACTIVITIES,
  ACTIVITY_NAME,
  pickActiveKm,
  subjectCode,
  weakCells,
  type Activity,
  type DpdKm,
  type KmCell,
  type KmEpisodes,
  type KmView,
} from "../../shared/km";

type User = { id: string; role: string };

export { defaultDpdSubject } from "../../shared/km";

const KM_KEY = "km";
export interface KmSettings {
  dpdImport: boolean;
}

export function getKmSettings(): KmSettings {
  const row = db.select({ value: schema.setting.value }).from(schema.setting).where(eq(schema.setting.key, KM_KEY)).get();
  try {
    const v = row ? (JSON.parse(row.value) as Partial<KmSettings>) : {};
    return { dpdImport: v.dpdImport !== false };
  } catch {
    return { dpdImport: true };
  }
}

export function setKmSettings(s: KmSettings) {
  const value = JSON.stringify({ dpdImport: s.dpdImport });
  db.insert(schema.setting)
    .values({ key: KM_KEY, value })
    .onConflictDoUpdate({ target: schema.setting.key, set: { value, updatedAt: new Date() } })
    .run();
}

/** Visible KM questions of a KM (mc with 4 options), joined with this user's result. */
function kmQuestionsFrom(user: User, kmId: string) {
  const admin = user.role === "admin";
  return sql`
    FROM kennismeting_reader kr
    JOIN reader r ON r.id = kr.reader_id ${admin ? sql`` : sql`AND r.published = 1`}
    JOIN lesson l ON l.reader_id = r.id ${admin ? sql`` : sql`AND l.status = 'ready'`}
    JOIN question q ON q.lesson_id = l.id
      AND q.type = 'mc' AND json_array_length(json_extract(q.data, '$.options')) = 4
    LEFT JOIN question_result qr ON qr.question_id = q.id AND qr.user_id = ${user.id}
    WHERE kr.km_id = ${kmId}`;
}

export async function kmQuestionIds(
  user: User,
  km: { id: string },
  filter: { readerId?: string; activity?: Activity },
): Promise<{ id: string; readerId: string; activity: Activity | null }[]> {
  const rows = db.all<{ id: string; readerId: string; activity: Activity | null }>(sql`
    SELECT q.id AS id, kr.reader_id AS readerId, q.activity AS activity ${kmQuestionsFrom(user, km.id)}
    ${filter.readerId ? sql`AND kr.reader_id = ${filter.readerId}` : sql``}
    ${filter.activity ? sql`AND q.activity = ${filter.activity}` : sql``}
    ORDER BY kr.position, l.position, q.id`);
  return rows;
}

/** The active KM (see pickActiveKm), or null when there is none. */
export function activeKm(now = new Date()) {
  return pickActiveKm(db.select().from(schema.kennismeting).all(), startOfDay(now).getTime());
}

type WeakCell = KmView["weak"]["cells"][number];

/**
 * Weak spots from the latest DPD KM with any answers: its subject rows mapped to the (visible)
 * KM readers by `dpdSubject` (trimmed, case-insensitive). `count` is how many KM questions that
 * reader x activity has here. Empty when nothing maps or nothing is weak.
 */
function dpdWeakCells(kms: DpdKm[], readers: KmView["readers"], cells: KmCell[]): WeakCell[] {
  const latest = kms
    .filter((k) => Object.values(k.totals).some((t) => t && t.total > 0))
    .sort((a, b) => b.km - a.km)[0];
  if (!latest) return [];
  const norm = (s: string) => s.trim().toLowerCase();
  const bySubject = new Map<string, KmView["readers"][number]>();
  for (const r of readers) if (!bySubject.has(norm(r.subject))) bySubject.set(norm(r.subject), r);
  // KM questions per reader × activity: a weak spot must be practisable.
  const counts = new Map(cells.map((c) => [`${c.readerId}|${c.activity}`, c.total]));
  const candidates: { key: string; correct: number; total: number }[] = [];
  for (const s of latest.subjects) {
    const reader = bySubject.get(norm(s.subject));
    if (!reader) continue;
    for (const a of ACTIVITIES) {
      const c = s.cells[a];
      const key = `${reader.readerId}|${a}`;
      if (c && (counts.get(key) ?? 0) > 0) candidates.push({ key, correct: c.correct, total: c.total });
    }
  }
  return weakCells(candidates, 2, 3).map((key) => {
    const [readerId, activity] = key.split("|") as [string, Activity];
    const reader = readers.find((r) => r.readerId === readerId)!;
    return { readerId, activity, label: `${reader.code} · ${ACTIVITY_NAME[activity]}`, count: counts.get(key)! };
  });
}

export async function kmView(user: User, now = new Date()): Promise<KmView> {
  const dpd = loadDpdResults(user.id);
  const dpdEmail = db.select({ e: schema.user.dpdEmail }).from(schema.user).where(eq(schema.user.id, user.id)).get()?.e ?? null;
  const empty: KmView = {
    km: null,
    readers: [],
    cells: [],
    wrong: 0,
    practised: 0,
    lastCorrect: 0,
    totalQuestions: 0,
    weak: { source: "practice", cells: [] },
    dpd,
    dpdEmail,
    dpdImport: getKmSettings().dpdImport,
    summaries: [],
    episodes: [],
    resume: null,
  };
  const all = db.select().from(schema.kennismeting).all();
  const km = pickActiveKm(all, startOfDay(now).getTime());
  if (!km) return empty;
  const daysTo = daysBetween(dayKey(now), dayKey(new Date(km.date)));

  const admin = user.role === "admin";
  const kmReaders = db
    .select({
      readerId: schema.kennismetingReader.readerId,
      title: schema.reader.title,
      questions: schema.kennismetingReader.questions,
      dpdSubject: schema.kennismetingReader.dpdSubject,
      published: schema.reader.published,
    })
    .from(schema.kennismetingReader)
    .innerJoin(schema.reader, eq(schema.reader.id, schema.kennismetingReader.readerId))
    .where(eq(schema.kennismetingReader.kmId, km.id))
    .orderBy(asc(schema.kennismetingReader.position))
    .all();
  // `current` is the same for everyone: if that reader is hidden from a student, no visible one is current.
  const maxQ = Math.max(0, ...kmReaders.map((r) => r.questions));
  const currentId = kmReaders.find((r) => r.questions === maxQ)?.readerId;
  const readers = kmReaders.filter((r) => admin || r.published).map((r) => ({
    readerId: r.readerId,
    title: r.title,
    subject: r.dpdSubject,
    code: subjectCode(r.dpdSubject),
    questions: r.questions,
    current: r.readerId === currentId,
  }));

  const cells = db
    .all<{ readerId: string; activity: Activity | null; total: number; answered: number; correct: number }>(sql`
      SELECT kr.reader_id AS readerId, q.activity AS activity, COUNT(*) AS total,
        COUNT(qr.question_id) AS answered, COALESCE(SUM(qr.last_correct), 0) AS correct
      ${kmQuestionsFrom(user, km.id)}
      GROUP BY kr.reader_id, q.activity`)
    .map((c): KmCell => ({ ...c }));

  let totalQuestions = 0, practised = 0, lastCorrect = 0;
  for (const c of cells) {
    totalQuestions += c.total;
    practised += c.answered;
    lastCorrect += c.correct;
  }

  const byReader = new Map(readers.map((r) => [r.readerId, r]));
  const weakKeys = weakCells(
    cells.filter((c) => c.activity).map((c) => ({ key: `${c.readerId}|${c.activity}`, correct: c.correct, total: c.answered })),
    3,
  );
  const weak = weakKeys.map((key) => {
    const [readerId, activity] = key.split("|") as [string, Activity];
    const cell = cells.find((c) => c.readerId === readerId && c.activity === activity)!;
    return { readerId, activity, label: `${byReader.get(readerId)!.code} · ${ACTIVITY_NAME[activity]}`, count: cell.total };
  });

  const dpdWeak = dpd ? dpdWeakCells(dpd.kms, readers, cells) : [];

  const visibleIds = readers.map((r) => r.readerId);
  const withSummary = visibleIds.length
    ? new Set(
        db.select({ id: schema.readerSummary.readerId, md: schema.readerSummary.markdown }).from(schema.readerSummary)
          .where(inArray(schema.readerSummary.readerId, visibleIds)).all().filter((r) => r.md).map((r) => r.id),
      )
    : new Set<string>();

  const { episodes, resume } = kmEpisodes(user, readers.map((r) => r.readerId));

  return {
    ...empty,
    km: { id: km.id, name: km.name, date: km.date, daysTo, past: daysTo < 0 },
    readers,
    cells,
    wrong: practised - lastCorrect,
    practised,
    lastCorrect,
    totalQuestions,
    weak: dpdWeak.length ? { source: "dpd", cells: dpdWeak } : { source: "practice", cells: weak },
    summaries: visibleIds.filter((id) => withSummary.has(id)),
    episodes,
    resume,
  };
}

/**
 * Ready weekly episodes per (already visible) KM reader, in the given order, with this user's progress.
 * `resume` is the listed, unfinished, started episode touched most recently.
 */
function kmEpisodes(user: User, readerIds: string[]): { episodes: KmEpisodes[]; resume: KmView["resume"] } {
  if (!readerIds.length) return { episodes: [], resume: null };
  const eps = db
    .select({ readerId: schema.readerEpisode.readerId, week: schema.readerEpisode.week, title: schema.readerEpisode.title, chapters: schema.readerEpisode.chapters })
    .from(schema.readerEpisode)
    .where(and(inArray(schema.readerEpisode.readerId, readerIds), eq(schema.readerEpisode.status, "ready")))
    .orderBy(asc(schema.readerEpisode.week))
    .all();
  const progress = new Map(
    db
      .select()
      .from(schema.episodeProgress)
      .where(and(eq(schema.episodeProgress.userId, user.id), inArray(schema.episodeProgress.readerId, readerIds)))
      .all()
      .map((p) => [`${p.readerId}|${p.week}`, p]),
  );
  let resume: KmView["resume"] = null;
  let latest = -Infinity;
  const episodes = readerIds.map((readerId): KmEpisodes => ({
    readerId,
    episodes: eps
      .filter((e) => e.readerId === readerId && e.chapters.length > 0)
      .map((e) => {
        const totalMs = episodeTotalMs(e.chapters);
        const p = progress.get(`${readerId}|${e.week}`);
        const listenMs = p?.listenMs ?? 0;
        const positionMs = p?.positionMs ?? 0;
        const done = totalMs > 0 && listenMs >= LISTENED_SHARE * totalMs;
        const at = p?.updatedAt.getTime() ?? 0;
        if (p && !done && positionMs > 0 && at > latest) {
          latest = at;
          resume = { readerId, week: e.week };
        }
        return { week: e.week, title: e.title ?? "", durationSec: Math.round(totalMs / 1000), positionMs, listenMs, done };
      }),
  }));
  return { episodes, resume };
}

export interface KmCard {
  id: string;
  readerId: string;
  lessonCode: string;
  front: string;
  back: string;
  known: boolean;
}

/**
 * Flashcards of the KM readers' ready lessons (same visibility as the questions), shuffled, max 200.
 * Unknown = never reviewed or last rated 1 (Again); legacy reviews without a rating count as known.
 */
export function kmCards(user: User, km: { id: string }, opts: { readerId?: string; unknown?: boolean }, limit = 200): KmCard[] {
  const admin = user.role === "admin";
  const rows = db.all<Omit<KmCard, "known"> & { known: number }>(sql`
    SELECT f.id AS id, kr.reader_id AS readerId, l.code AS lessonCode, f.front AS front, f.back AS back,
      (cr.flashcard_id IS NOT NULL AND COALESCE(cr.last_rating, 0) != 1) AS known
    FROM kennismeting_reader kr
    JOIN reader r ON r.id = kr.reader_id ${admin ? sql`` : sql`AND r.published = 1`}
    JOIN lesson l ON l.reader_id = r.id ${admin ? sql`` : sql`AND l.status = 'ready'`}
    JOIN flashcard f ON f.lesson_id = l.id
    LEFT JOIN card_review cr ON cr.flashcard_id = f.id AND cr.user_id = ${user.id}
    WHERE kr.km_id = ${km.id}
    ${opts.readerId ? sql`AND kr.reader_id = ${opts.readerId}` : sql``}`);
  const cards = rows.map((r): KmCard => ({ ...r, known: !!r.known }));
  return shuffle(opts.unknown ? cards.filter((c) => !c.known) : cards).slice(0, limit);
}
