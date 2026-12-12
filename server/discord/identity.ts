// Who is this Discord user on the site? Linked accounts play as themselves (XP, streaks);
// everyone else plays as a guest. Linking: /link gives a one-time code that the logged-in
// student confirms on the site (/discord/link?code=…), or one click on the site (OAuth, see
// roles/). Every unlink also ends the account's Linked Roles.
import { eq, lt } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { db, schema } from "../db";
import { displayName } from "../middleware";
import type { Participant } from "../live/battle";
import { recordError } from "./events";
import { dropRoles } from "./roles/push";

export interface DiscordUserLike {
  id: string;
  username: string;
  globalName?: string | null;
}

export interface Identity {
  discordId: string;
  /** Site user id when linked. */
  userId: string | null;
  name: string;
  isAdmin: boolean;
  /** The language chosen on the site (linked users), else null. */
  locale: "nl" | "en" | null;
  participant: Participant;
}

export const guestId = (discordId: string) => `discord:${discordId}`;
/** At most 40 characters, cut between characters: never half an emoji. */
const discordName = (u: DiscordUserLike) => Array.from(u.globalName || u.username).slice(0, 40).join("");

export function linkedUser(discordId: string) {
  return (
    db
      .select({ user: schema.user, link: schema.discordLink })
      .from(schema.discordLink)
      .innerJoin(schema.user, eq(schema.user.id, schema.discordLink.userId))
      .where(eq(schema.discordLink.discordUserId, discordId))
      .get() ?? null
  );
}

export function identify(u: DiscordUserLike): Identity {
  const row = linkedUser(u.id);
  if (row) {
    // Students hidden from the leaderboard show under their Discord name on public boards.
    const name = row.user.showOnLeaderboard ? displayName(row.user) : discordName(u);
    const isAdmin = row.user.role === "admin";
    return { discordId: u.id, userId: row.user.id, name, isAdmin, locale: row.user.locale ?? null, participant: { id: row.user.id, name, guest: false, isAdmin } };
  }
  const name = discordName(u);
  return { discordId: u.id, userId: null, name, isAdmin: false, locale: null, participant: { id: guestId(u.id), name, guest: true } };
}

// ---------- link codes ----------

/** No 0/O, 1/I/L: easy to read and type. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const LINK_CODE_TTL_MS = 10 * 60_000;

/** Pretty form for display: ABCD-EFGH. */
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
/** Accepts "abcd-efgh", "ABCD EFGH", … */
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function createLinkCode(u: DiscordUserLike, now = Date.now()) {
  db.delete(schema.discordLinkCode).where(lt(schema.discordLinkCode.expiresAt, new Date(now))).run();
  db.delete(schema.discordLinkCode).where(eq(schema.discordLinkCode.discordUserId, u.id)).run();
  for (;;) {
    const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const expiresAt = new Date(now + LINK_CODE_TTL_MS);
    const inserted = db
      .insert(schema.discordLinkCode)
      .values({ code, discordUserId: u.id, discordName: discordName(u), expiresAt })
      .onConflictDoNothing()
      .returning()
      .all();
    if (inserted.length) return { code, expiresAt };
  }
}

export function peekLinkCode(raw: string, now = Date.now()) {
  const code = normalizeCode(raw);
  if (code.length !== 8) return null;
  const row = db.select().from(schema.discordLinkCode).where(eq(schema.discordLinkCode.code, code)).get();
  if (!row || row.expiresAt.getTime() < now) return null;
  return row;
}

// ---------- linking ----------

export interface DiscordAccount extends DiscordUserLike {
  avatar?: string | null;
  locale?: string | null;
}
export type LinkStatus = "linked" | "replaced" | "same" | "taken";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A Discord account that is no longer linked loses its Linked Roles (in the background). */
const releaseRoles = (discordId: string) => void dropRoles(discordId).catch((err) => recordError("roles drop", err));

/**
 * A site user has at most one Discord account and the other way round: linking a new one
 * replaces the old link (`previous`); a Discord account linked to someone else is refused.
 */
function link(tx: Tx, userId: string, d: DiscordUserLike): { status: LinkStatus; previous?: string } {
  const owner = tx.select().from(schema.discordLink).where(eq(schema.discordLink.discordUserId, d.id)).get();
  if (owner && owner.userId !== userId) return { status: "taken" };
  if (owner) {
    tx.update(schema.discordLink).set({ discordName: discordName(d) }).where(eq(schema.discordLink.discordUserId, d.id)).run();
    return { status: "same" };
  }
  const previous = tx.select().from(schema.discordLink).where(eq(schema.discordLink.userId, userId)).get();
  if (previous) tx.delete(schema.discordLink).where(eq(schema.discordLink.userId, userId)).run();
  tx.insert(schema.discordLink).values({ discordUserId: d.id, userId, discordName: discordName(d) }).run();
  return previous ? { status: "replaced", previous: previous.discordUserId } : { status: "linked" };
}

/** Link a Discord account to this site user (one-click linking), with the rules of /link. */
export function linkDiscordAccount(userId: string, d: DiscordAccount): { status: LinkStatus; previous?: string } {
  const res = db.transaction((tx) => link(tx, userId, d));
  if (res.previous) releaseRoles(res.previous);
  return res;
}

export type ConfirmResult =
  | { ok: true; discordName: string; discordUserId: string }
  | { ok: false; error: "INVALID_CODE" | "DISCORD_TAKEN" };

/** Link the code's Discord account to this site user (see `link` for the rules). */
export function confirmLinkCode(raw: string, userId: string, now = Date.now()): ConfirmResult {
  let previous: string | undefined;
  const res = db.transaction((tx): ConfirmResult => {
    const code = normalizeCode(raw);
    const row = tx.select().from(schema.discordLinkCode).where(eq(schema.discordLinkCode.code, code)).get();
    if (!row || row.expiresAt.getTime() < now) return { ok: false, error: "INVALID_CODE" };
    const linked = link(tx, userId, { id: row.discordUserId, username: row.discordName });
    if (linked.status === "taken") return { ok: false, error: "DISCORD_TAKEN" };
    tx.delete(schema.discordLinkCode).where(eq(schema.discordLinkCode.code, code)).run();
    previous = linked.previous;
    return { ok: true, discordName: row.discordName, discordUserId: row.discordUserId };
  });
  if (previous) releaseRoles(previous);
  return res;
}

export function unlinkDiscord(discordId: string) {
  const removed = db.delete(schema.discordLink).where(eq(schema.discordLink.discordUserId, discordId)).returning().all().length > 0;
  if (removed) releaseRoles(discordId);
  return removed;
}

export function unlinkUser(userId: string) {
  const removed = db.delete(schema.discordLink).where(eq(schema.discordLink.userId, userId)).returning().all()[0] ?? null;
  if (removed) releaseRoles(removed.discordUserId);
  return removed;
}

export function linkForUser(userId: string) {
  return db.select().from(schema.discordLink).where(eq(schema.discordLink.userId, userId)).get() ?? null;
}

/** Linked site users for a list of Discord ids (one query). */
export function linkedUsers(discordIds: string[]) {
  if (!discordIds.length) return new Map<string, string>();
  const rows = db.select().from(schema.discordLink).all();
  const want = new Set(discordIds);
  return new Map(rows.filter((r) => want.has(r.discordUserId)).map((r) => [r.discordUserId, r.userId]));
}

