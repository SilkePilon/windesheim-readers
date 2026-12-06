import { Hono } from "hono";
import { asc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { db, schema } from "../db";
import { requireAdmin, requireUser, type AppEnv } from "../middleware";
import * as input from "../lib/input";
import { getKmSettings, setKmSettings } from "../lib/km";
import { startOfDay } from "../lib/time";
import { pickActiveKm } from "../../shared/km";

type KmBody = z.infer<typeof input.kmBody>;

const settingsBody = z.object({ dpdImport: z.boolean() }).strict();

/** Every reader id in the body must exist (admins may use unpublished readers). */
function readersExist(body: KmBody) {
  const ids = body.readers.map((r) => r.readerId);
  const found = db.select({ id: schema.reader.id }).from(schema.reader).where(inArray(schema.reader.id, ids)).all();
  return found.length === ids.length;
}

const unknownReader = { error: "VALIDATION", issues: [{ code: "custom", path: ["readers"], message: "Unknown reader" }] } as const;

function writeReaders(tx: Pick<typeof db, "insert">, kmId: string, body: KmBody) {
  tx.insert(schema.kennismetingReader)
    .values(body.readers.map((r, position) => ({ kmId, readerId: r.readerId, questions: r.questions, position, dpdSubject: r.dpdSubject })))
    .run();
}

export const adminKm = new Hono<AppEnv>()
  .use(requireUser, requireAdmin)

  .get("/", (c) => {
    const kms = db.select().from(schema.kennismeting).orderBy(asc(schema.kennismeting.date)).all();
    const rows = db
      .select({
        kmId: schema.kennismetingReader.kmId,
        readerId: schema.kennismetingReader.readerId,
        title: schema.reader.title,
        questions: schema.kennismetingReader.questions,
        position: schema.kennismetingReader.position,
        dpdSubject: schema.kennismetingReader.dpdSubject,
      })
      .from(schema.kennismetingReader)
      .innerJoin(schema.reader, eq(schema.reader.id, schema.kennismetingReader.readerId))
      .orderBy(asc(schema.kennismetingReader.position))
      .all();
    const activeId = pickActiveKm(kms, startOfDay().getTime())?.id ?? null;
    return c.json({
      kms: kms.map((km) => ({
        id: km.id,
        name: km.name,
        date: km.date,
        dpdNumber: km.dpdNumber,
        active: km.id === activeId,
        readers: rows
          .filter((r) => r.kmId === km.id)
          .map(({ kmId: _k, ...r }) => r),
      })),
      dpdImport: getKmSettings().dpdImport,
    });
  })

  .put("/settings", async (c) => {
    const body = settingsBody.parse(await c.req.json());
    setKmSettings(body);
    return c.json(body);
  })

  .post("/", async (c) => {
    const body = input.kmBody.parse(await c.req.json());
    if (!readersExist(body)) return c.json(unknownReader, 400);
    const id = nanoid();
    const date = startOfDay(new Date(body.date)).getTime();
    db.transaction((tx) => {
      tx.insert(schema.kennismeting).values({ id, name: body.name, date, dpdNumber: body.dpdNumber }).run();
      writeReaders(tx, id, body);
    });
    return c.json({ id }, 201);
  })

  .patch("/:id", async (c) => {
    const id = c.req.param("id");
    const body = input.kmBody.parse(await c.req.json());
    if (!db.select({ id: schema.kennismeting.id }).from(schema.kennismeting).where(eq(schema.kennismeting.id, id)).get()) return c.json({ error: "NOT_FOUND" }, 404);
    if (!readersExist(body)) return c.json(unknownReader, 400);
    const date = startOfDay(new Date(body.date)).getTime();
    db.transaction((tx) => {
      tx.update(schema.kennismeting).set({ name: body.name, date, dpdNumber: body.dpdNumber }).where(eq(schema.kennismeting.id, id)).run();
      tx.delete(schema.kennismetingReader).where(eq(schema.kennismetingReader.kmId, id)).run();
      writeReaders(tx, id, body);
    });
    return c.json({ id });
  })

  .delete("/:id", (c) => {
    const res = db.delete(schema.kennismeting).where(eq(schema.kennismeting.id, c.req.param("id"))).returning({ id: schema.kennismeting.id }).all();
    if (!res.length) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({ ok: true });
  });
