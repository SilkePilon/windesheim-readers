import { eq } from "drizzle-orm";
import { db, schema } from "../db";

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
