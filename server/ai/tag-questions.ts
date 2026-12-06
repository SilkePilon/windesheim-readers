// HBO-i activity tags for existing questions (spec §2): a background job per reader that sends
// batches of questions to the generation model and stores the returned activity per question.
// Running state is in memory (resets on restart); the tags themselves are the durable progress.
import { generateText, Output } from "ai";
import { asc, eq, inArray, isNull, and } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { ACTIVITIES, type Activity } from "../../shared/km";
import { getModel } from "./providers";
import { aiStubEnabled } from "./speech";

/** One-line definitions of the HBO-i activities, written for the AI (tagging prompt + quiz schema). */
export const ACTIVITY_DEFINITIONS =
  "analyseren: een situatie, probleem of eis begrijpen en uitsplitsen; " +
  "adviseren: opties afwegen en een aanbeveling doen; " +
  "ontwerpen: een oplossing modelleren en ontwerpen; " +
  "realiseren: bouwen, configureren, code, berekeningen; " +
  "manage_control: beheren, testen, monitoren en verbeteren";

const BATCH = 40;

export type TagItem = { id: string; prompt: string; options: string[]; answer: string; lessonTitle: string };
export type TagResult = { id: string; activity: Activity }[];
export type TagDeps = { generate?: (items: TagItem[]) => Promise<TagResult> };

const tagSchema = z.object({
  tags: z.array(
    z.object({
      id: z.string().describe("Het id van de vraag, precies zoals gegeven"),
      activity: z.enum(ACTIVITIES).describe(ACTIVITY_DEFINITIONS),
    }),
  ),
});

const stubGenerate = async (items: TagItem[]): Promise<TagResult> => items.map((i) => ({ id: i.id, activity: "analyseren" as const }));

async function modelGenerate(items: TagItem[]): Promise<TagResult> {
  const { output } = await generateText({
    model: await getModel("generation"),
    instructions: `Je bent een ervaren hbo-docent. Je ordent toetsvragen naar de HBO-i beroepsactiviteit waar de vraag het best bij past. Kies voor elke vraag precies één activiteit.\n${ACTIVITY_DEFINITIONS}\nGeef voor elke vraag het id terug, precies zoals gegeven.`,
    prompt: JSON.stringify(items),
    output: Output.object({ schema: tagSchema }),
  });
  return output.tags;
}

const running = new Set<string>();
const lastError = new Map<string, string>();
const jobs = new Map<string, Promise<void>>();

const questionsOf = (readerId: string) =>
  db
    .select({ id: schema.question.id, activity: schema.question.activity })
    .from(schema.question)
    .innerJoin(schema.lesson, eq(schema.question.lessonId, schema.lesson.id))
    .where(eq(schema.lesson.readerId, readerId));

export async function tagStatus(readerId: string) {
  const qs = await questionsOf(readerId);
  return {
    tagged: qs.filter((q) => q.activity).length,
    total: qs.length,
    running: running.has(readerId),
    error: lastError.get(readerId) ?? null,
  };
}

async function run(readerId: string, all: boolean, deps: TagDeps) {
  try {
    const generate = deps.generate ?? (aiStubEnabled() ? stubGenerate : modelGenerate);
    const rows = await db
      .select({ q: schema.question, lessonTitle: schema.lesson.title })
      .from(schema.question)
      .innerJoin(schema.lesson, eq(schema.question.lessonId, schema.lesson.id))
      .where(and(eq(schema.lesson.readerId, readerId), all ? undefined : isNull(schema.question.activity)))
      .orderBy(asc(schema.question.id));
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      const items: TagItem[] = chunk.map(({ q, lessonTitle }) => {
        const d = q.data;
        return {
          id: q.id,
          prompt: q.prompt,
          options: d.type === "mc" ? d.options : [],
          answer: d.type === "mc" ? (d.options[d.answer] ?? "") : d.type === "tf" ? String(d.answer) : d.type === "fill" ? d.answers.join(" / ") : d.type === "order" ? d.items.join(" > ") : d.modelAnswer,
          lessonTitle,
        };
      });
      const known = new Set(items.map((x) => x.id));
      const byActivity = new Map<Activity, string[]>();
      for (const t of await generate(items)) {
        if (!known.has(t.id) || !ACTIVITIES.includes(t.activity)) continue;
        byActivity.set(t.activity, [...(byActivity.get(t.activity) ?? []), t.id]);
      }
      for (const [activity, ids] of byActivity)
        await db.update(schema.question).set({ activity }).where(inArray(schema.question.id, ids));
    }
  } catch (e) {
    console.error(`[tag questions ${readerId}]`, e);
    lastError.set(readerId, e instanceof Error ? e.message : String(e));
  } finally {
    running.delete(readerId);
    jobs.delete(readerId);
  }
}

/** Start tagging in the background. False when a job for this reader is already running. */
export function startTagging(readerId: string, opts: { all?: boolean } = {}, deps: TagDeps = {}) {
  if (running.has(readerId)) return false;
  running.add(readerId);
  lastError.delete(readerId);
  jobs.set(readerId, run(readerId, !!opts.all, deps));
  return true;
}

/** Resolves when the reader's current job (if any) has finished. For tests. */
export const tagJobDone = (readerId: string) => jobs.get(readerId) ?? Promise.resolve();
