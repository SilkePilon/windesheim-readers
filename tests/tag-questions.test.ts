import { beforeAll, describe, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { db, runMigrations, schema } from "../server/db";
import { ACTIVITIES } from "../shared/km";

runMigrations();
process.env.AI_STUB = "1";
const { startTagging, tagJobDone, tagStatus } = await import("../server/ai/tag-questions");

const R = "tg-reader";
const L = "tg-L1";
const ids = Array.from({ length: 45 }, (_, i) => `tg-q${i}`);
const activities = () => db.select({ id: schema.question.id, a: schema.question.activity }).from(schema.question).where(inArray(schema.question.id, ids)).all();

beforeAll(() => {
  db.insert(schema.reader).values({ id: R, title: "R", fileName: "a.pdf", status: "ready", published: true }).run();
  db.insert(schema.lesson).values({ id: L, readerId: R, code: "1.1", title: "Les", week: 1, position: 0, startPage: 1, endPage: 2, status: "ready" }).run();
  db.insert(schema.question)
    .values(
      ids.map((id, i) => ({
        id,
        lessonId: L,
        type: i % 2 ? ("open" as const) : ("mc" as const),
        prompt: `Vraag ${i}`,
        data: i % 2 ? { type: "open" as const, modelAnswer: "m", rubric: ["p"] } : { type: "mc" as const, options: ["a", "b", "c", "d"], answer: 0, explanation: "e" },
      })),
    )
    .run();
});

describe("tag questions", () => {
  test("tags every question; a second start while running is refused", async () => {
    expect(startTagging(R, {})).toBe(true);
    expect(startTagging(R, {})).toBe(false);
    expect((await tagStatus(R)).running).toBe(true);
    await tagJobDone(R);
    const rows = activities();
    expect(rows.every((r) => ACTIVITIES.includes(r.a!))).toBe(true);
    expect(await tagStatus(R)).toEqual({ tagged: 45, total: 45, running: false, error: null });
  });

  test("all:false leaves tagged questions alone, all:true overwrites", async () => {
    db.update(schema.question).set({ activity: "ontwerpen" }).where(eq(schema.question.id, ids[0]!)).run();
    startTagging(R, { all: false });
    await tagJobDone(R);
    expect(activities().find((r) => r.id === ids[0])!.a).toBe("ontwerpen");
    startTagging(R, { all: true });
    await tagJobDone(R);
    expect(activities().find((r) => r.id === ids[0])!.a).toBe("analyseren");
  });

  test("unknown ids from the model are ignored; untagged ones get the tag", async () => {
    db.update(schema.question).set({ activity: null }).where(inArray(schema.question.id, ids)).run();
    startTagging(R, {}, { generate: async (items) => [{ id: "nope", activity: "adviseren" }, { id: items[0]!.id, activity: "realiseren" }] });
    await tagJobDone(R);
    const rows = activities();
    expect(rows.filter((r) => r.a).map((r) => r.a)).toEqual(["realiseren", "realiseren"]); // first item of each of the two batches (40 + 5)
    expect((await tagStatus(R)).error).toBeNull();
  });
});
