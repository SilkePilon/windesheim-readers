/**
 * The account's own data, for the privacy rights in /privacy: a full export, deleting the
 * account (by the student, or after a year without activity), and pruning what has expired.
 */
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { db, schema } from "../db";
import { dropRoles } from "../discord/roles/push";
import { forgetSeen } from "../middleware";
import { deleteScreenshot, screenshotPath, screenshotType } from "./feedback-store";
import { DAY } from "./rate-limit";
import { dayKey } from "./time";

/** An account with no activity for this long is deleted (see the privacy policy). */
export const INACTIVE_MS = 365 * DAY;
/** Daily AI usage counters only drive "today's limit"; a month of history is plenty. */
const AI_USAGE_MS = 30 * DAY;
/** The sign-in email log (rate limits only need a day of it). */
const EMAIL_LOG_MS = 2 * DAY;

/** A stored screenshot as a data: URL, so the export holds the picture itself; null when the file is gone. */
async function screenshotDataUrl(name: string): Promise<string | null> {
  const path = screenshotPath(name);
  const file = path ? Bun.file(path) : null;
  if (!file || !(await file.exists())) return null;
  return `data:${screenshotType(name)};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`;
}

/** Everything stored about this account, as one JSON-ready object (GET /api/me/export). Secrets (session and Discord tokens) stay out. */
export async function exportAccount(userId: string) {
  const u = db.select().from(schema.user).where(eq(schema.user.id, userId)).get();
  if (!u) return null;
  const where = (t: { userId: AnySQLiteColumn }) => eq(t.userId, userId);
  const link = db.select().from(schema.discordLink).where(eq(schema.discordLink.userId, userId)).get() ?? null;
  const oauth = link
    ? db
        .select({ scope: schema.discordOauth.scope, lastPushed: schema.discordOauth.lastPushed, updatedAt: schema.discordOauth.updatedAt })
        .from(schema.discordOauth)
        .where(eq(schema.discordOauth.userId, userId))
        .get() ?? null
    : null;
  const discordId = link?.discordUserId;

  const attempts = db.select().from(schema.attempt).where(where(schema.attempt)).all();
  const lessonProgress = db.select().from(schema.lessonProgress).where(where(schema.lessonProgress)).all();
  const cardReviews = db.select().from(schema.cardReview).where(where(schema.cardReview)).all();
  const questionResults = db.select().from(schema.questionResult).where(where(schema.questionResult)).all();

  // Lesson codes and titles next to the ids, so the file reads without the database.
  const lessonIds = [...new Set([...attempts, ...lessonProgress, ...cardReviews].map((r) => r.lessonId).filter((x): x is string => !!x))];
  const lessons = lessonIds.length
    ? db.select({ id: schema.lesson.id, code: schema.lesson.code, title: schema.lesson.title }).from(schema.lesson).where(inArray(schema.lesson.id, lessonIds)).all()
    : [];

  return {
    exportedAt: new Date().toISOString(),
    about:
      "All data Windesheim Readers stores about your account. Tutor chats, open answers and explanations are not stored, only their scores. See /privacy.",
    // The whole row: it holds no secrets.
    account: u,
    sessions: db
      .select({ createdAt: schema.session.createdAt, expiresAt: schema.session.expiresAt, ipAddress: schema.session.ipAddress, userAgent: schema.session.userAgent })
      .from(schema.session)
      .where(eq(schema.session.userId, userId))
      .all(),
    stats: db.select().from(schema.userStats).where(eq(schema.userStats.userId, userId)).get() ?? null,
    lessons,
    lessonProgress,
    attempts,
    cardReviews,
    questionResults,
    xpEvents: db.select().from(schema.xpEvent).where(where(schema.xpEvent)).all(),
    badges: db.select().from(schema.userBadge).where(where(schema.userBadge)).all(),
    quests: db.select().from(schema.questProgress).where(where(schema.questProgress)).all(),
    episodeProgress: db.select().from(schema.episodeProgress).where(where(schema.episodeProgress)).all(),
    kennismetingDays: db.select().from(schema.kmDay).where(where(schema.kmDay)).all(),
    dpdResults: db.select().from(schema.dpdResult).where(where(schema.dpdResult)).all(),
    aiUsage: db.select().from(schema.aiUsage).where(where(schema.aiUsage)).all(),
    feedback: await Promise.all(
      db
        .select()
        .from(schema.feedback)
        .where(eq(schema.feedback.userId, userId))
        .all()
        .map(async ({ screenshot, userId: _, ...f }) => ({ ...f, screenshot: screenshot ? await screenshotDataUrl(screenshot) : null })),
    ),
    discord: link
      ? {
          discordUserId: link.discordUserId,
          discordName: link.discordName,
          linkedAt: link.linkedAt,
          linkedRoles: oauth,
          dailyAnswers: db.select().from(schema.discordDailyAnswer).where(eq(schema.discordDailyAnswer.discordUserId, discordId!)).all(),
          events: db.select().from(schema.discordEvent).where(eq(schema.discordEvent.discordUserId, discordId!)).all(),
        }
      : null,
  };
}

/**
 * Deletes the account and everything tied to it: progress (cascades), feedback with its
 * screenshots, sign-in email log, and on Discord the link, Linked Roles (cleared and revoked),
 * daily answers and usage log. Returns false when there was no such account, or (with
 * `inactiveAt`) when it turned out to be active after all.
 *
 * A screenshot that can't be deleted throws before anything else is touched, so the account
 * stays and a retry deletes it all; no file is orphaned.
 */
export async function deleteAccount(userId: string, opts: { inactiveAt?: number } = {}): Promise<boolean> {
  const u = db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId)).get();
  if (!u) return false;
  const stillInactive = () => opts.inactiveAt === undefined || isInactive(userId, opts.inactiveAt);
  if (!stillInactive()) return false;

  const reports = db.select({ screenshot: schema.feedback.screenshot }).from(schema.feedback).where(eq(schema.feedback.userId, userId)).all();
  for (const r of reports) if (r.screenshot) await deleteScreenshot(r.screenshot);
  db.update(schema.feedback).set({ screenshot: null }).where(eq(schema.feedback.userId, userId)).run();

  const link = db.select().from(schema.discordLink).where(eq(schema.discordLink.userId, userId)).get();
  if (link) {
    // Before the user row goes: dropRoles needs the stored tokens to clear and revoke them. It is
    // best effort, like unlinking: when Discord can't be reached the tokens are forgotten anyway
    // (we keep nothing of a deleted account), and the student can remove the app in Discord.
    db.delete(schema.discordLink).where(eq(schema.discordLink.userId, userId)).run();
    await dropRoles(link.discordUserId).catch((err) => console.error("[account] Discord roles drop failed", err));
    const id = link.discordUserId;
    db.delete(schema.discordDailyAnswer).where(eq(schema.discordDailyAnswer.discordUserId, id)).run();
    db.delete(schema.discordEvent).where(eq(schema.discordEvent.discordUserId, id)).run();
    db.delete(schema.discordLinkCode).where(eq(schema.discordLinkCode.discordUserId, id)).run();
  }

  // Screenshots of reports sent while we were busy above: their rows go in the transaction,
  // their files right after it.
  let late: string[] = [];
  const deleted = db.transaction((tx) => {
    // The sweep's snapshot may be stale: someone who came back in the meantime keeps the account.
    if (!stillInactive()) return false;
    late = tx
      .delete(schema.feedback)
      .where(eq(schema.feedback.userId, userId))
      .returning({ screenshot: schema.feedback.screenshot })
      .all()
      .flatMap((r) => (r.screenshot ? [r.screenshot] : []));
    tx.delete(schema.emailSendLog).where(eq(schema.emailSendLog.email, u.email.toLowerCase())).run();
    // Sessions, progress, XP, badges, DPD scores, Discord tokens: ON DELETE CASCADE.
    tx.delete(schema.user).where(eq(schema.user.id, userId)).run();
    return true;
  });
  for (const name of late) await deleteScreenshot(name).catch((err) => console.error("[account] late screenshot delete failed", err));
  if (deleted) forgetSeen(userId);
  return deleted;
}

/** No visit and no XP for INACTIVE_MS before `now`. */
function inactiveWhere(now: number) {
  const cutoff = new Date(now - INACTIVE_MS);
  return and(
    lt(sql`coalesce(${schema.user.lastSeenAt}, ${schema.user.createdAt})`, cutoff.getTime()),
    // XP earned on Discord (a linked account that never opens the site) also counts as activity.
    or(isNull(schema.userStats.lastActiveDay), lt(schema.userStats.lastActiveDay, dayKey(cutoff))),
  );
}

const inactiveQuery = () =>
  db.select({ id: schema.user.id }).from(schema.user).leftJoin(schema.userStats, eq(schema.userStats.userId, schema.user.id));

/** Accounts with no visit and no XP for INACTIVE_MS. */
export function inactiveAccounts(now = Date.now()): string[] {
  return inactiveQuery().where(inactiveWhere(now)).all().map((r) => r.id);
}

function isInactive(userId: string, now: number) {
  return !!inactiveQuery().where(and(eq(schema.user.id, userId), inactiveWhere(now))).get();
}

/** The daily privacy sweep: inactive accounts, expired sign-in data, old counters. */
export async function sweepPersonalData(now = Date.now()) {
  let accounts = 0;
  for (const id of inactiveAccounts(now)) {
    try {
      if (await deleteAccount(id, { inactiveAt: now })) accounts++;
    } catch (err) {
      console.error("[privacy] could not delete an inactive account", err);
    }
  }
  const at = new Date(now);
  const sessions = db.delete(schema.session).where(lt(schema.session.expiresAt, at)).returning({ id: schema.session.id }).all().length;
  db.delete(schema.verification).where(lt(schema.verification.expiresAt, at)).run();
  db.delete(schema.discordLinkCode).where(lt(schema.discordLinkCode.expiresAt, at)).run();
  // The email gate also prunes these, but only when an email is sent; the policy promises 2 days.
  db.delete(schema.emailSendLog).where(lt(schema.emailSendLog.createdAt, new Date(now - EMAIL_LOG_MS))).run();
  db.delete(schema.aiUsage).where(lt(schema.aiUsage.day, dayKey(new Date(now - AI_USAGE_MS)))).run();
  // Discord guests (not linked) have no account to expire with; their daily answers go after a year.
  db.delete(schema.discordDailyAnswer).where(lt(schema.discordDailyAnswer.day, dayKey(new Date(now - INACTIVE_MS)))).run();
  return { accounts, sessions };
}
