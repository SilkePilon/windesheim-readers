import { eq } from "drizzle-orm";
import { db, schema } from "../db";

/** An episode or lesson summary counts as heard at this share of its length. */
export const LISTENED_SHARE = 0.9;

/** Total playing time of an episode (or any chaptered audio) in ms. */
export const episodeTotalMs = (chapters: { durationMs: number }[]) => chapters.reduce((a, c) => a + c.durationMs, 0);

type User = { id: string; role: string };

/** The reader when this user may see it: published, or any reader for admins. */
export async function visibleReader(user: User, readerId: string) {
  const r = await db.query.reader.findFirst({ where: eq(schema.reader.id, readerId) });
  if (!r || (!r.published && user.role !== "admin")) return null;
  return r;
}
