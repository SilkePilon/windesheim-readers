// One short AI exam summary per reader (spec §7): a background job whose status is persisted in
// `reader_summary`. Running state is in memory (a restart marks "generating" rows as error on boot).
import { generateText, Output } from "ai";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { getPageText } from "./pipeline";
import { readerReferenceRule, readerWording } from "./content-rules";
import { createModel, getRoleConfig } from "./providers";
import { aiStubEnabled } from "./speech";

/** Throws when the markdown lacks the two required headings (exact line match) or has an H1. */
export function checkSummaryHeadings(markdown: string, language: string) {
  const h = headings(language);
  const lines = markdown.split("\n").map((l) => l.trimEnd());
  const missing = [h.short, h.confused].filter((x) => !lines.includes(x));
  if (missing.length) throw new Error(language === "en" ? `Summary lacks the required heading(s): ${missing.join(", ")}` : `Samenvatting mist de verplichte kop(pen): ${missing.join(", ")}`);
  if (lines.some((l) => /^# /.test(l))) throw new Error(language === "en" ? "Summary contains an H1 heading" : "Samenvatting bevat een H1-kop");
}

export const SUMMARY_TEXT_LIMIT = 60_000;

export type SummaryLesson = {
  id: string;
  code: string;
  title: string;
  week: number;
  summary: string | null;
  keyPoints: string[] | null;
  terms: { term: string; definition: string }[];
  text: string;
  generatedAt: number;
};
export type SummaryGenerated = { markdown: string; provider: string; model: string };
export type SummaryDeps = { generate?: (input: { language: string; title: string; lessons: SummaryLesson[] }) => Promise<SummaryGenerated> };

const headings = (language: string) =>
  language === "en" ? { short: "## In short", confused: "## Easily confused" } : { short: "## In het kort", confused: "## Verwarbaar" };

const outputSchema = z.object({ markdown: z.string().describe("De volledige samenvatting in markdown") });

/** Keep whole lessons' page text while the total stays within the limit (drops from the end). */
export function trimLessonTexts<T extends { text: string }>(lessons: T[], limit = SUMMARY_TEXT_LIMIT): T[] {
  let used = 0;
  let full = false;
  return lessons.map((l) => {
    if (full || used + l.text.length > limit) {
      full = true;
      return { ...l, text: "" };
    }
    used += l.text.length;
    return l;
  });
}

function material(lessons: SummaryLesson[], language: string) {
  const en = language === "en";
  return trimLessonTexts(lessons)
    .map((l) =>
      [
        `### ${l.code} ${l.title} (week ${l.week})`,
        l.summary ? `${en ? "Summary" : "Samenvatting"}:\n${l.summary}` : "",
        l.keyPoints?.length ? `${en ? "Key points" : "Kernpunten"}:\n${l.keyPoints.map((k) => `- ${k}`).join("\n")}` : "",
        l.terms.length ? `${en ? "Terms" : "Begrippen"}:\n${l.terms.map((t) => `- ${t.term}: ${t.definition}`).join("\n")}` : "",
        l.text ? `${en ? "Page text" : "Paginatekst"}:\n${l.text}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    )
    .join("\n\n---\n\n");
}

function stubGenerate({ language, title }: { language: string; title: string }): SummaryGenerated {
  const h = headings(language);
  const en = language === "en";
  const markdown = `${h.short}\n\n- ${en ? "Key point" : "Kernpunt"} 1\n- ${en ? "Key point" : "Kernpunt"} 2\n\n## ${title}\n\n- ${en ? "Stub topic" : "Stubonderwerp"}\n\n${h.confused}\n\n- **A** ${en ? "versus" : "versus"} **B**: ${en ? "stub difference" : "stubverschil"}\n`;
  return { markdown, provider: "stub", model: "stub" };
}

async function modelGenerate(input: { language: string; title: string; lessons: SummaryLesson[] }): Promise<SummaryGenerated> {
  const { language } = input;
  const h = headings(language);
  const en = language === "en";
  const gen = await getRoleConfig("generation");
  const instructions = en
    ? `You are an experienced teacher. Write a compact exam summary of the reader "${input.title}" in English, as markdown of about 800-1200 words.
Structure, exactly:
${h.short}
(5-8 points)
one "##" section per topic, with bullets and small tables where they help
${h.confused}
(pairs of terms that are easy to mix up, each with the difference)
Use exactly these two headings, on their own line, without extra words. No H1, no introduction, no closing remarks.
Never cite [[PAGINA n]] page markers.
${readerReferenceRule(language)}`
    : `Je bent een ervaren docent. Schrijf een compacte tentamensamenvatting van de reader "${input.title}" in het Nederlands, als markdown van ongeveer 800-1200 woorden.
Structuur, precies:
${h.short}
(5-8 punten)
één "##"-kop per onderwerp, met opsommingen en kleine tabellen waar die helpen
${h.confused}
(paren begrippen die makkelijk door elkaar gehaald worden, elk met het verschil)
Gebruik precies deze twee koppen, op een eigen regel, zonder extra woorden. Geen H1, geen inleiding, geen afsluiting.
Citeer nooit [[PAGINA n]]-markeringen.
${readerReferenceRule(language)}`;
  const { output } = await generateText({
    model: createModel(gen.provider, gen.model, gen.apiKey),
    instructions,
    prompt: material(input.lessons, language),
    output: Output.object({ schema: outputSchema }),
  });
  return { markdown: output.markdown, provider: gen.provider, model: gen.model };
}

const running = new Set<string>();
const jobs = new Map<string, Promise<void>>();

const readyLessons = (readerId: string) =>
  db
    .select()
    .from(schema.lesson)
    .where(and(eq(schema.lesson.readerId, readerId), eq(schema.lesson.status, "ready")))
    .orderBy(asc(schema.lesson.position))
    .all();

const snapshotOf = (lessons: { id: string; generatedAt: Date | number | null }[]) =>
  lessons.map((l) => ({ id: l.id, generatedAt: l.generatedAt ? +l.generatedAt : 0 }));

/** True when the lessons changed since the summary was made (added, removed or regenerated; order ignored). */
export function summaryIsStale(
  row: { sourceSnapshot: { id: string; generatedAt: number }[] | null },
  lessons: { id: string; generatedAt: Date | number | null }[],
): boolean {
  const snap = row.sourceSnapshot ?? [];
  const now = snapshotOf(lessons);
  if (snap.length !== now.length) return true;
  const was = new Map(snap.map((s) => [s.id, s.generatedAt]));
  return now.some((l) => was.get(l.id) !== l.generatedAt);
}

/** Admin view: null when no summary was ever requested. */
export async function summaryStatus(readerId: string) {
  const row = db.select().from(schema.readerSummary).where(eq(schema.readerSummary.readerId, readerId)).get();
  if (!row) return null;
  return { status: row.status, error: row.error, generatedAt: row.generatedAt, stale: summaryIsStale(row, readyLessons(readerId)) };
}

async function run(readerId: string, deps: SummaryDeps) {
  try {
    const reader = await db.query.reader.findFirst({ where: eq(schema.reader.id, readerId) });
    if (!reader) throw new Error("Reader not found");
    const lessons = readyLessons(readerId);
    const language = reader.language;
    if (!lessons.length) throw new Error(language === "en" ? "No ready lessons" : "Geen klare lessen");
    const terms = db.select().from(schema.term).where(inArray(schema.term.lessonId, lessons.map((l) => l.id))).all();
    const input = lessons.map((l): SummaryLesson => ({
      id: l.id,
      code: l.code,
      title: l.title,
      week: l.week,
      summary: l.summary,
      keyPoints: l.keyPoints,
      terms: terms.filter((t) => t.lessonId === l.id),
      text: "",
      generatedAt: l.generatedAt ? +l.generatedAt : 0,
    }));
    const generate = deps.generate ?? (aiStubEnabled() ? async (i) => stubGenerate(i) : modelGenerate);
    if (!deps.generate && !aiStubEnabled())
      for (const [i, l] of lessons.entries()) input[i]!.text = await getPageText(readerId, l.startPage, l.endPage);
    const out = await generate({ language, title: reader.title, lessons: input });
    const markdown = readerWording(out.markdown, language).trim();
    if (!markdown) throw new Error(language === "en" ? "The model returned an empty summary" : "Het model gaf een lege samenvatting");
    checkSummaryHeadings(markdown, language);
    await db
      .update(schema.readerSummary)
      .set({ status: "ready", error: null, markdown, generatedAt: new Date(), provider: out.provider, model: out.model, sourceSnapshot: snapshotOf(lessons) })
      .where(eq(schema.readerSummary.readerId, readerId));
  } catch (e) {
    console.error(`[exam summary ${readerId}]`, e);
    // The markdown column stays untouched: a failed regeneration keeps the previous summary.
    await db
      .update(schema.readerSummary)
      .set({ status: "error", error: e instanceof Error ? e.message : String(e) })
      .where(eq(schema.readerSummary.readerId, readerId))
      .catch((e2) => console.error(`[exam summary ${readerId}] could not store the error`, e2));
  } finally {
    running.delete(readerId);
    jobs.delete(readerId);
  }
}

/** Start generating in the background. False when a job for this reader is already running. */
export function startExamSummary(readerId: string, deps: SummaryDeps = {}) {
  if (running.has(readerId)) return false;
  db.insert(schema.readerSummary)
    .values({ readerId, status: "generating", error: null })
    .onConflictDoUpdate({ target: schema.readerSummary.readerId, set: { status: "generating", error: null } })
    .run();
  running.add(readerId);
  jobs.set(
    readerId,
    run(readerId, deps).catch((e) => console.error(`[exam summary ${readerId}] unrecoverable`, e)),
  );
  return true;
}

/** Resolves when the reader's current job (if any) has finished. For tests. */
export const summaryJobDone = (readerId: string) => jobs.get(readerId) ?? Promise.resolve();
