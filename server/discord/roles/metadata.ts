// What Discord knows about a student for Linked Roles: five values that server admins can
// require for a role ("Level ≥ 5", "Windesheim account linked"). The records are registered
// once per application (bot start, see index.ts); the values are pushed per student (push.ts).
import { createHash } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { ApplicationRoleConnectionMetadataType, type RESTPutAPIApplicationRoleConnectionMetadataJSONBody } from "discord.js";
import { db, schema } from "../../db";
import { isAllowedEmail } from "../../env";
import { dayKey, previousDay } from "../../lib/time";
import { levelFromXp } from "../../../shared/game";

const AT_LEAST = ApplicationRoleConnectionMetadataType.IntegerGreaterThanOrEqual;
const IS = ApplicationRoleConnectionMetadataType.BooleanEqual;

/** Base English, Dutch in `nl` (Discord's locale code). Keys never change: roles refer to them. */
export const ROLE_METADATA = [
  {
    type: AT_LEAST,
    key: "level",
    name: "Level",
    name_localizations: { nl: "Level" },
    description: "Level on Windesheim Readers",
    description_localizations: { nl: "Level op Windesheim Readers" },
  },
  {
    type: AT_LEAST,
    key: "xp",
    name: "XP",
    name_localizations: { nl: "XP" },
    description: "XP earned on Windesheim Readers",
    description_localizations: { nl: "XP verdiend op Windesheim Readers" },
  },
  {
    type: AT_LEAST,
    key: "streak",
    name: "Day streak",
    name_localizations: { nl: "Dagen op rij" },
    description: "Days in a row of practice",
    description_localizations: { nl: "Dagen op rij geoefend" },
  },
  {
    type: AT_LEAST,
    key: "badges",
    name: "Badges",
    name_localizations: { nl: "Badges" },
    description: "Badges earned on Windesheim Readers",
    description_localizations: { nl: "Badges verdiend op Windesheim Readers" },
  },
  {
    type: IS,
    key: "student",
    name: "Windesheim account linked",
    name_localizations: { nl: "Windesheim-account gekoppeld" },
    description: "Signed in with a Windesheim email address",
    description_localizations: { nl: "Ingelogd met een Windesheim-e-mailadres" },
  },
] satisfies RESTPutAPIApplicationRoleConnectionMetadataJSONBody;

/** Registering again is only needed when the records (or the application) change. */
export const metadataHash = (appId: string) => createHash("sha1").update(`${appId}:${JSON.stringify(ROLE_METADATA)}`).digest("hex");

export interface RoleMetadata {
  level: number;
  xp: number;
  /** Effective: 0 once a day was missed, even before the next award resets the stored streak. */
  streak: number;
  badges: number;
  /** Sign-up is limited to these domains, so 1 means a verified Windesheim account. */
  student: 0 | 1;
}

export function metadataFor(userId: string, now = new Date()): RoleMetadata {
  const u = db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId)).get();
  const s = db.select().from(schema.userStats).where(eq(schema.userStats.userId, userId)).get();
  const badges = db.select({ n: count() }).from(schema.userBadge).where(eq(schema.userBadge.userId, userId)).get()?.n ?? 0;
  const xp = s?.xp ?? 0;
  // Day keys (YYYY-MM-DD, Amsterdam) compare as strings.
  const alive = !!s?.lastActiveDay && s.lastActiveDay >= previousDay(dayKey(now));
  return { level: levelFromXp(xp).level, xp, streak: alive ? s.streak : 0, badges, student: u && isAllowedEmail(u.email) ? 1 : 0 };
}
