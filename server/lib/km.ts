import { eq } from "drizzle-orm";
import { db, schema } from "../db";

/** Default DPD subject name for a reader: its course without a trailing "BC<n>", else its title. */
export function defaultDpdSubject(course: string | null, title: string): string {
  const c = course?.replace(/\s*BC\d+\s*$/, "").trim();
  return c || title;
}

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
