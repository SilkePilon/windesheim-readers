import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { shuffle } from "./answers";
import { daysBetween, dayKey, startOfDay } from "./time";
import {
  ACTIVITY_NAME,
  pickActiveKm,
  subjectCode,
  weakCells,
  type Activity,
  type KmCell,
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
    return { dpdImport: v.dpdImport === true };
  } catch {
    return { dpdImport: false };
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

export async function kmView(user: User, now = new Date()): Promise<KmView> {
  const empty: KmView = {
    km: null,
    readers: [],
    cells: [],
    wrong: 0,
    practised: 0,
    lastCorrect: 0,
    totalQuestions: 0,
    weak: { source: "practice", cells: [] },
    dpd: null,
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

  return {
    ...empty,
    km: { id: km.id, name: km.name, date: km.date, daysTo, past: daysTo < 0 },
    readers,
    cells,
    wrong: practised - lastCorrect,
    practised,
    lastCorrect,
    totalQuestions,
    weak: { source: "practice", cells: weak },
  };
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
