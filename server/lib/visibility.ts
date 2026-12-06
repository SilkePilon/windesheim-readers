import { eq } from "drizzle-orm";
import { db, schema } from "../db";

type User = { id: string; role: string };

/** The reader when this user may see it: published, or any reader for admins. */
export async function visibleReader(user: User, readerId: string) {
  const r = await db.query.reader.findFirst({ where: eq(schema.reader.id, readerId) });
  if (!r || (!r.published && user.role !== "admin")) return null;
  return r;
}
