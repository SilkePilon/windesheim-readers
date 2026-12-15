import { websocket } from "@hono/bun";
import { env } from "./env";
import { runMigrations } from "./db";
import { recoverInterruptedJobs } from "./ai/pipeline";
import { recoverAudio } from "./ai/audio";
import { backfillBadges } from "./lib/badges";
import { sweepFeedbackScreenshots } from "./lib/feedback-store";
import { sweepPersonalData } from "./lib/account";
import { DAY } from "./lib/rate-limit";
import { app } from "./app";
import { bootBot, stopBot } from "./discord/bot";
import { recordError } from "./discord/events";

runMigrations();
await recoverInterruptedJobs();
await recoverAudio();
// Existing accounts silently get the badges their data already earns (once per catalogue version).
void backfillBadges()
  .then((r) => r.users && console.log(`[badges] backfill: ${r.granted} badges for ${r.users} users`))
  .catch((err) => console.error("[badges] backfill failed", err));

// The retention periods of /privacy, now and then once a day: screenshots of reports done for
// 90+ days, accounts inactive for a year, expired sessions and sign-in links, old counters.
// (Tests import app.ts, not this file; the guard is for anything that imports it under bun test.)
if (process.env.NODE_ENV !== "test") {
  const sweep = () => {
    void sweepFeedbackScreenshots()
      .then((n) => n && console.log(`[feedback] removed ${n} old screenshots`))
      .catch((err) => console.error("[feedback] screenshot sweep failed", err));
    void sweepPersonalData()
      .then((r) => r.accounts && console.log(`[privacy] deleted ${r.accounts} inactive accounts`))
      .catch((err) => console.error("[privacy] sweep failed", err));
  };
  sweep();
  setInterval(sweep, DAY).unref?.();
}

// The Discord bot runs in this process when it's enabled (Admin → Discord). It never throws.
bootBot();

// Backstop: a stray rejected promise (say, a Discord reply that failed after its handler
// returned) must not take the whole site down. Bun would otherwise exit on it.
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
  recordError("unhandled rejection", reason);
});

// As PID 1 in a container nothing stops the process on SIGTERM unless we handle it.
// The bot gets a moment to leave voice channels and close its gateway session.
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, () => {
    void Promise.race([stopBot(), Bun.sleep(1500)]).finally(() => process.exit(0));
  });

console.log(`API listening on http://localhost:${env.port}`);

export default {
  port: env.port,
  fetch: app.fetch,
  // Backstop only: live/battle.ts already refuses messages over LIMITS.battleMessage (4 KB).
  // Bun closes a connection that sends a frame over this size.
  websocket: { ...websocket, maxPayloadLength: 64 * 1024 },
  idleTimeout: 120, // seconds; AI generation requests can take a while
};
