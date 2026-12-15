/**
 * The account's own data, for the privacy rights in /privacy: a full export, deleting the
 * account (by the student, or after a year without activity), and pruning what has expired.
 */
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { db, schema } from "../db";
import { dropRoles } from "../discord/roles/push";
import { forgetSeen } from "../middleware";
import { deleteScreenshot } from "./feedback-store";
import { DAY } from "./rate-limit";
import { dayKey } from "./time";

/** An account with no activity for this long is deleted (see the privacy policy). */
export const INACTIVE_MS = 365 * DAY;
/** Daily AI usage counters only drive "today's limit"; a month of history is plenty. */
const AI_USAGE_MS = 30 * DAY;

/** Everything stored about this account, as one JSON-ready object (GET /api/me/export). */
export function exportAccount(userId: string) {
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
    account: {
      email: u.email,
      name: u.name,
      nickname: u.nickname,
      role: u.role,
      showOnLeaderboard: u.showOnLeaderboard,
      locale: u.locale,
      dpdEmail: u.dpdEmail,
      createdAt: u.createdAt,
      lastSeenAt: u.lastSeenAt,
    },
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
    feedback: db
      .select({
        message: schema.feedback.message,
        context: schema.feedback.context,
        hasScreenshot: sql<boolean>`${schema.feedback.screenshot} is not null`,
        status: schema.feedback.status,
        githubUrl: schema.feedback.githubUrl,
        createdAt: schema.feedback.createdAt,
      })
      .from(schema.feedback)
      .where(eq(schema.feedback.userId, userId))
      .all(),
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
 * daily answers and usage log. Returns false when there was no such account.
 */
export async function deleteAccount(userId: string): Promise<boolean> {
  const u = db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId)).get();
  if (!u) return false;

  const link = db.select().from(schema.discordLink).where(eq(schema.discordLink.userId, userId)).get();
  if (link) {
    // Before the user row goes: dropRoles needs the stored tokens to clear and revoke them.
    db.delete(schema.discordLink).where(eq(schema.discordLink.userId, userId)).run();
    await dropRoles(link.discordUserId).catch((err) => console.error("[account] Discord roles drop failed", err));
    const id = link.discordUserId;
    db.delete(schema.discordDailyAnswer).where(eq(schema.discordDailyAnswer.discordUserId, id)).run();
    db.delete(schema.discordEvent).where(eq(schema.discordEvent.discordUserId, id)).run();
    db.delete(schema.discordLinkCode).where(eq(schema.discordLinkCode.discordUserId, id)).run();
  }

  const reports = db.select({ screenshot: schema.feedback.screenshot }).from(schema.feedback).where(eq(schema.feedback.userId, userId)).all();
  for (const r of reports) {
    if (r.screenshot) await deleteScreenshot(r.screenshot).catch((err) => console.error("[account] screenshot delete failed", err));
  }
  db.transaction((tx) => {
    tx.delete(schema.feedback).where(eq(schema.feedback.userId, userId)).run();
    tx.delete(schema.emailSendLog).where(eq(schema.emailSendLog.email, u.email.toLowerCase())).run();
    // Sessions, progress, XP, badges, DPD scores, Discord tokens: ON DELETE CASCADE.
    tx.delete(schema.user).where(eq(schema.user.id, userId)).run();
  });
  forgetSeen(userId);
  return true;
}

/** Accounts with no visit and no XP for INACTIVE_MS. */
export function inactiveAccounts(now = Date.now()): string[] {
  const cutoff = new Date(now - INACTIVE_MS);
  const cutoffDay = dayKey(cutoff);
  return db
    .select({ id: schema.user.id })
    .from(schema.user)
    .leftJoin(schema.userStats, eq(schema.userStats.userId, schema.user.id))
    .where(
      and(
        lt(sql`coalesce(${schema.user.lastSeenAt}, ${schema.user.createdAt})`, cutoff.getTime()),
        // XP earned on Discord (a linked account that never opens the site) also counts as activity.
        or(isNull(schema.userStats.lastActiveDay), lt(schema.userStats.lastActiveDay, cutoffDay)),
      ),
    )
    .all()
    .map((r) => r.id);
}

/** The daily privacy sweep: inactive accounts, expired sign-in data, old counters. */
export async function sweepPersonalData(now = Date.now()) {
  let accounts = 0;
  for (const id of inactiveAccounts(now)) {
    try {
      if (await deleteAccount(id)) accounts++;
    } catch (err) {
      console.error("[privacy] could not delete an inactive account", err);
    }
  }
  const at = new Date(now);
  const sessions = db.delete(schema.session).where(lt(schema.session.expiresAt, at)).returning({ id: schema.session.id }).all().length;
  db.delete(schema.verification).where(lt(schema.verification.expiresAt, at)).run();
  db.delete(schema.aiUsage).where(lt(schema.aiUsage.day, dayKey(new Date(now - AI_USAGE_MS)))).run();
  // Discord guests (not linked) have no account to expire with; their daily answers go after a year.
  db.delete(schema.discordDailyAnswer).where(lt(schema.discordDailyAnswer.day, dayKey(new Date(now - INACTIVE_MS)))).run();
  return { accounts, sessions };
}
