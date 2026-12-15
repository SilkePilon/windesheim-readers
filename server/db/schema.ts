import { sqliteTable, text, integer, real, primaryKey, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type { FeedbackContext } from "../../shared/feedback";
import type { Activity } from "../../shared/km";

const now = sql`(unixepoch() * 1000)`;
const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

// ---------- better-auth tables ----------

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: ts("created_at").notNull().default(now),
  updatedAt: ts("updated_at").notNull().default(now),
  role: text("role", { enum: ["user", "admin"] }).notNull().default("user"),
  nickname: text("nickname"),
  showOnLeaderboard: integer("show_on_leaderboard", { mode: "boolean" }).notNull().default(true),
  locale: text("locale", { enum: ["nl", "en"] }), // null = never chosen (UI follows the browser)
  /** Email used for DPD (Kennismeting) results; null = not set. */
  dpdEmail: text("dpd_email"),
  /** Last request with a session, to the hour (see server/middleware.ts); null = createdAt. Drives the inactivity cleanup. */
  lastSeenAt: ts("last_seen_at"),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: ts("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: ts("created_at").notNull().default(now),
  updatedAt: ts("updated_at").notNull().default(now),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: ts("created_at").notNull().default(now),
  updatedAt: ts("updated_at").notNull().default(now),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().default(now),
  updatedAt: ts("updated_at").notNull().default(now),
});

// ---------- app settings ----------

export const setting = sqliteTable("setting", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: ts("updated_at").notNull().default(now),
});

// ---------- readers & content ----------

export type ReaderStatus = "extracting" | "structuring" | "review" | "generating" | "ready" | "error";

export const reader = sqliteTable("reader", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  course: text("course"),
  fileName: text("file_name").notNull(),
  pageCount: integer("page_count").notNull().default(0),
  language: text("language").notNull().default("nl"),
  status: text("status").$type<ReaderStatus>().notNull().default("extracting"),
  error: text("error"),
  published: integer("published", { mode: "boolean" }).notNull().default(false),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().default(now),
});

export const readerPage = sqliteTable(
  "reader_page",
  {
    readerId: text("reader_id").notNull().references(() => reader.id, { onDelete: "cascade" }),
    page: integer("page").notNull(),
    text: text("text").notNull(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.page] })],
);

export type LessonStatus = "pending" | "generating" | "ready" | "error";

export const lesson = sqliteTable(
  "lesson",
  {
    id: text("id").primaryKey(),
    readerId: text("reader_id").notNull().references(() => reader.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // e.g. 1.2A
    title: text("title").notNull(),
    week: integer("week").notNull().default(1),
    position: integer("position").notNull().default(0),
    startPage: integer("start_page").notNull(),
    endPage: integer("end_page").notNull(),
    status: text("status").$type<LessonStatus>().notNull().default("pending"),
    error: text("error"),
    summary: text("summary"), // markdown
    keyPoints: text("key_points", { mode: "json" }).$type<string[]>(),
    generatedAt: ts("generated_at"),
  },
  (t) => [index("lesson_reader_idx").on(t.readerId)],
);

export const term = sqliteTable(
  "term",
  {
    id: text("id").primaryKey(),
    lessonId: text("lesson_id").notNull().references(() => lesson.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    definition: text("definition").notNull(),
  },
  (t) => [index("term_lesson_idx").on(t.lessonId)],
);

export const flashcard = sqliteTable(
  "flashcard",
  {
    id: text("id").primaryKey(),
    lessonId: text("lesson_id").notNull().references(() => lesson.id, { onDelete: "cascade" }),
    front: text("front").notNull(),
    back: text("back").notNull(),
  },
  (t) => [index("flashcard_lesson_idx").on(t.lessonId)],
);

export type QuestionType = "mc" | "tf" | "fill" | "order" | "open";
export type QuestionData =
  | { type: "mc"; options: string[]; answer: number; explanation: string }
  | { type: "tf"; answer: boolean; explanation: string }
  | { type: "fill"; answers: string[]; explanation: string }
  | { type: "order"; items: string[]; explanation: string } // items in correct order
  | { type: "open"; modelAnswer: string; rubric: string[] };

export const question = sqliteTable(
  "question",
  {
    id: text("id").primaryKey(),
    lessonId: text("lesson_id").notNull().references(() => lesson.id, { onDelete: "cascade" }),
    type: text("type").$type<QuestionType>().notNull(),
    prompt: text("prompt").notNull(),
    data: text("data", { mode: "json" }).$type<QuestionData>().notNull(),
    difficulty: integer("difficulty").notNull().default(2), // 1..3
    /** Kennismeting activity tag; null = untagged. */
    activity: text("activity").$type<Activity>(),
  },
  (t) => [index("question_lesson_idx").on(t.lessonId)],
);

export type LessonAudioStatus = "pending" | "generating" | "ready" | "error";
export interface LessonAudioChapter {
  /** 1-based; file UPLOAD_DIR/audio/<lessonId>/<n>.mp3 */
  n: number;
  durationMs: number;
  bytes: number;
}

/** "Luisterles": one spoken summary per lesson, shared by every student. */
export const lessonAudio = sqliteTable("lesson_audio", {
  lessonId: text("lesson_id").primaryKey().references(() => lesson.id, { onDelete: "cascade" }),
  /** Status of the latest generation job. `chapters` always describes the files on disk. */
  status: text("status").$type<LessonAudioStatus>().notNull().default("pending"),
  /** The lesson content was regenerated after this audio was made. */
  stale: integer("stale", { mode: "boolean" }).notNull().default(false),
  /** Internal (admin only, never sent to students). */
  script: text("script", { mode: "json" }).$type<import("../ai/audio-script").AudioScript>(),
  chapters: text("chapters", { mode: "json" }).$type<LessonAudioChapter[]>().notNull().default(sql`'[]'`),
  provider: text("provider"),
  model: text("model"),
  voice: text("voice"),
  generatedAt: ts("generated_at"),
  error: text("error"),
  updatedAt: ts("updated_at").notNull().default(now),
});

export type ReaderEpisodeStatus = "pending" | "generating" | "ready" | "error";

/** Whole-reader audio: one episode per week, shared by every student. */
export const readerEpisode = sqliteTable(
  "reader_episode",
  {
    readerId: text("reader_id").notNull().references(() => reader.id, { onDelete: "cascade" }),
    week: integer("week").notNull(),
    status: text("status").$type<ReaderEpisodeStatus>().notNull().default("pending"),
    error: text("error"),
    title: text("title"),
    /** Internal (admin only, never sent to students). */
    script: text("script", { mode: "json" }).$type<import("../ai/episode-script").EpisodeScript>(),
    chapters: text("chapters", { mode: "json" }).$type<LessonAudioChapter[]>().notNull().default(sql`'[]'`),
    generatedAt: ts("generated_at"),
    provider: text("provider"),
    model: text("model"),
    voice: text("voice"),
    /** The lessons (and their generation time) this episode was made from, to detect staleness. */
    sourceSnapshot: text("source_snapshot", { mode: "json" })
      .$type<{ lessonId: string; generatedAt: number | null; startPage: number; endPage: number }[]>(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.week] })],
);

// ---------- learning state ----------

export const cardReview = sqliteTable(
  "card_review",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    flashcardId: text("flashcard_id").notNull().references(() => flashcard.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id").notNull().references(() => lesson.id, { onDelete: "cascade" }),
    due: ts("due").notNull(),
    stability: real("stability").notNull(),
    difficulty: real("difficulty").notNull(),
    elapsedDays: integer("elapsed_days").notNull(),
    scheduledDays: integer("scheduled_days").notNull(),
    learningSteps: integer("learning_steps").notNull().default(0),
    reps: integer("reps").notNull(),
    lapses: integer("lapses").notNull(),
    state: integer("state").notNull(),
    lastReview: ts("last_review"),
    lastRating: integer("last_rating"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.flashcardId] }), index("card_review_due_idx").on(t.userId, t.due)],
);

export type AttemptKind = "quiz" | "explain" | "battle" | "review" | "session";

export const attempt = sqliteTable(
  "attempt",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id").references(() => lesson.id, { onDelete: "cascade" }),
    kind: text("kind").$type<AttemptKind>().notNull(),
    score: integer("score").notNull(),
    maxScore: integer("max_score").notNull(),
    createdAt: ts("created_at").notNull().default(now),
  },
  (t) => [index("attempt_user_idx").on(t.userId, t.lessonId)],
);

export const xpEvent = sqliteTable(
  "xp_event",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    reason: text("reason").notNull(),
    createdAt: ts("created_at").notNull().default(now),
  },
  (t) => [
    index("xp_event_user_idx").on(t.userId, t.createdAt),
    // Badge counts per reason (cards reviewed, battles won, ...).
    index("xp_event_user_reason_idx").on(t.userId, t.reason),
    // Weekly leaderboard: range scan on createdAt.
    index("xp_event_created_user_idx").on(t.createdAt, t.userId),
  ],
);

export const userStats = sqliteTable(
  "user_stats",
  {
    userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
    xp: integer("xp").notNull().default(0),
    streak: integer("streak").notNull().default(0),
    longestStreak: integer("longest_streak").notNull().default(0),
    lastActiveDay: text("last_active_day"), // YYYY-MM-DD (Europe/Amsterdam)
  },
  // All-time leaderboard: order by xp desc without a sort.
  (t) => [index("user_stats_xp_idx").on(t.xp)],
);

export const lessonProgress = sqliteTable(
  "lesson_progress",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    lessonId: text("lesson_id").notNull().references(() => lesson.id, { onDelete: "cascade" }),
    summaryRead: integer("summary_read", { mode: "boolean" }).notNull().default(false),
    bestQuiz: real("best_quiz").notNull().default(0), // 0..1
    bestExplain: real("best_explain").notNull().default(0), // 0..1
    listenMs: integer("listen_ms").notNull().default(0), // luisterles resume position
    updatedAt: ts("updated_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.lessonId] })],
);

export const userBadge = sqliteTable(
  "user_badge",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    badge: text("badge").notNull(),
    earnedAt: ts("earned_at").notNull().default(now),
  },
  (t) => [uniqueIndex("user_badge_uq").on(t.userId, t.badge)],
);

export const questProgress = sqliteTable(
  "quest_progress",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    dayKey: text("day_key").notNull(), // YYYY-MM-DD (Europe/Amsterdam)
    questId: text("quest_id").notNull(),
    progress: integer("progress").notNull().default(0),
    seenLessons: text("seen_lessons", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    completedAt: ts("completed_at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.dayKey, t.questId] })],
);

// ---------- abuse protection ----------

/** Every sign-in email the server agreed to send; the hard email rate limits count these rows. */
export const emailSendLog = sqliteTable(
  "email_send_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    email: text("email").notNull(), // trimmed, lowercased
    ip: text("ip").notNull(), // rate-limit bucket of the client IP (IPv6 collapsed to /64)
    createdAt: ts("created_at").notNull(),
  },
  (t) => [
    index("email_send_log_email_idx").on(t.email, t.createdAt),
    index("email_send_log_ip_idx").on(t.ip, t.createdAt),
    index("email_send_log_created_idx").on(t.createdAt),
  ],
);

/** Daily usage counters per user (Amsterdam day), e.g. tutor messages for the daily limit. */
export const aiUsage = sqliteTable(
  "ai_usage",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    day: text("day").notNull(), // YYYY-MM-DD (Europe/Amsterdam)
    kind: text("kind", { enum: ["tutor", "explain", "grade"] }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day, t.kind] })],
);

// ---------- feedback ----------

/** Feedback and issue reports from users; the admin inbox. */
export const feedback = sqliteTable(
  "feedback",
  {
    id: text("id").primaryKey(),
    // SET NULL: a report outlives the account that sent it.
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    type: text("type", { enum: ["feedback", "bug", "idea"] }).notNull(),
    message: text("message").notNull(),
    context: text("context", { mode: "json" }).$type<FeedbackContext>().notNull(),
    /** File name in UPLOAD_DIR/feedback (`<id>.<ext>`), null when none or swept. */
    screenshot: text("screenshot"),
    status: text("status", { enum: ["new", "in_progress", "done"] }).notNull().default("new"),
    githubUrl: text("github_url"),
    createdAt: ts("created_at").notNull().default(now),
    /** Set explicitly on admin changes (the retention sweep counts from it, and doesn't touch it). */
    updatedAt: ts("updated_at").notNull().default(now),
  },
  (t) => [index("feedback_status_created_idx").on(t.status, t.createdAt)],
);

export const episodeProgress = sqliteTable(
  "episode_progress",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    readerId: text("reader_id").notNull().references(() => reader.id, { onDelete: "cascade" }),
    week: integer("week").notNull(),
    listenMs: integer("listen_ms").notNull().default(0),
    positionMs: integer("position_ms").notNull().default(0),
    awarded: integer("awarded", { mode: "boolean" }).notNull().default(false),
    updatedAt: ts("updated_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.readerId, t.week] })],
);

/** Latest answer per student and question, for picking what to practise next. */
export const questionResult = sqliteTable(
  "question_result",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    questionId: text("question_id").notNull().references(() => question.id, { onDelete: "cascade" }),
    lastCorrect: integer("last_correct", { mode: "boolean" }).notNull(),
    seen: integer("seen").notNull().default(1),
    lastAt: ts("last_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.questionId] })],
);

// ---------- kennismeting ----------

export const kennismeting = sqliteTable("kennismeting", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** KM day: ms at 00:00 Europe/Amsterdam. */
  date: integer("date", { mode: "number" }).notNull(),
  dpdNumber: integer("dpd_number"),
  createdAt: ts("created_at").notNull().default(now),
});

export const kennismetingReader = sqliteTable(
  "kennismeting_reader",
  {
    kmId: text("km_id").notNull().references(() => kennismeting.id, { onDelete: "cascade" }),
    readerId: text("reader_id").notNull().references(() => reader.id, { onDelete: "cascade" }),
    questions: integer("questions").notNull().default(20),
    position: integer("position").notNull(),
    dpdSubject: text("dpd_subject").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kmId, t.readerId] })],
);

/** Per user per day (YYYY-MM-DD, Europe/Amsterdam) KM practice totals. */
export const kmDay = sqliteTable(
  "km_day",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    answered: integer("answered").notNull().default(0),
    correct: integer("correct").notNull().default(0),
    xp: integer("xp").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

export const dpdResult = sqliteTable(
  "dpd_result",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    km: integer("km").notNull(),
    subject: text("subject").notNull(),
    activity: text("activity").notNull(),
    correct: integer("correct").notNull(),
    total: integer("total").notNull(),
    /** The KM was greyed out in DPD (not taken); the same on every row of that KM. */
    missed: integer("missed", { mode: "boolean" }).notNull().default(false),
    fetchedAt: ts("fetched_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.km, t.subject, t.activity] })],
);

export type ReaderSummaryStatus = "generating" | "ready" | "error";

export const readerSummary = sqliteTable("reader_summary", {
  readerId: text("reader_id").primaryKey().references(() => reader.id, { onDelete: "cascade" }),
  status: text("status").$type<ReaderSummaryStatus>().notNull().default("generating"),
  error: text("error"),
  markdown: text("markdown"),
  generatedAt: ts("generated_at"),
  provider: text("provider"),
  model: text("model"),
  /** The lessons (and their generation time) this summary was made from, to detect staleness. */
  sourceSnapshot: text("source_snapshot", { mode: "json" }).$type<{ id: string; generatedAt: number }[]>(),
});

// ---------- discord bot ----------

/** A Discord account linked to a site account (one each way). */
export const discordLink = sqliteTable("discord_link", {
  discordUserId: text("discord_user_id").primaryKey(),
  userId: text("user_id").notNull().unique().references(() => user.id, { onDelete: "cascade" }),
  /** Discord username at link time, shown on the profile. */
  discordName: text("discord_name").notNull(),
  linkedAt: ts("linked_at").notNull().default(now),
});

/**
 * Linked Roles: a student's Discord OAuth tokens (AES-GCM encrypted, server/lib/crypto.ts) and
 * the role metadata last pushed with them, so an unchanged payload isn't sent again.
 */
export const discordOauth = sqliteTable(
  "discord_oauth",
  {
    discordUserId: text("discord_user_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token").notNull(),
    expiresAt: ts("expires_at").notNull(),
    scope: text("scope").notNull(),
    lastPushed: text("last_pushed", { mode: "json" }).$type<{ platform_name: string; platform_username?: string; metadata: Record<string, string> }>(),
    updatedAt: ts("updated_at").notNull().default(now),
  },
  (t) => [index("discord_oauth_user_idx").on(t.userId)],
);

/** One-time codes from /link, confirmed on the site by the logged-in student. */
export const discordLinkCode = sqliteTable("discord_link_code", {
  code: text("code").primaryKey(),
  discordUserId: text("discord_user_id").notNull(),
  discordName: text("discord_name").notNull(),
  expiresAt: ts("expires_at").notNull(),
});

export interface DiscordGuildSettings {
  /** Readers this server practises; empty = every published reader. */
  readerIds: string[];
  /** Daily question: channel and hour (Europe/Amsterdam); null channel = off. */
  dailyChannelId: string | null;
  dailyHour: number;
  /** Language for shared messages (daily question, battle board, listening panel). */
  locale: "nl" | "en";
  /** Quiz question after each chapter of a listening session. */
  checkpoints: boolean;
  /** The bot may join voice channels (battles, listening). */
  voice: boolean;
  /** Read battle and checkpoint questions aloud when a TTS voice is configured. */
  speak: boolean;
}

export const discordGuild = sqliteTable("discord_guild", {
  guildId: text("guild_id").primaryKey(),
  name: text("name").notNull(),
  icon: text("icon"),
  /** The bot is currently in this server. */
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  settings: text("settings", { mode: "json" }).$type<Partial<DiscordGuildSettings>>().notNull().default(sql`'{}'`),
  joinedAt: ts("joined_at").notNull().default(now),
  updatedAt: ts("updated_at").notNull().default(now),
});

export const discordDaily = sqliteTable(
  "discord_daily",
  {
    guildId: text("guild_id").notNull(),
    day: text("day").notNull(), // YYYY-MM-DD (Europe/Amsterdam)
    channelId: text("channel_id").notNull(),
    messageId: text("message_id"),
    questionId: text("question_id").notNull().references(() => question.id, { onDelete: "cascade" }),
    closed: integer("closed", { mode: "boolean" }).notNull().default(false),
    createdAt: ts("created_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.guildId, t.day] })],
);

export const discordDailyAnswer = sqliteTable(
  "discord_daily_answer",
  {
    guildId: text("guild_id").notNull(),
    day: text("day").notNull(),
    discordUserId: text("discord_user_id").notNull(),
    correct: integer("correct", { mode: "boolean" }).notNull(),
    /** Index of the option picked, as shown (true/false: 0 = Waar, 1 = Niet waar); null for answers from before this was stored. */
    choice: integer("choice"),
    at: ts("at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.guildId, t.day, t.discordUserId] })],
);

/** Bot usage log for the admin page (pruned after 90 days). */
export const discordEvent = sqliteTable(
  "discord_event",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    guildId: text("guild_id"),
    discordUserId: text("discord_user_id"),
    kind: text("kind").notNull(),
    detail: text("detail", { mode: "json" }).$type<Record<string, unknown>>(),
    createdAt: ts("created_at").notNull().default(now),
  },
  (t) => [index("discord_event_created_idx").on(t.createdAt), index("discord_event_guild_idx").on(t.guildId, t.createdAt)],
);
