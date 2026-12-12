import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs tests/fixtures/discord-battle-check.ts in its own process with a short countdown.
test("battle engine: guests, auto-advance, observers and Activity instances", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wr-discord-battle-"));
  try {
    const proc = Bun.spawn(["bun", join(import.meta.dir, "fixtures/discord-battle-check.ts")], {
      env: { ...process.env, DATABASE_PATH: join(dir, "app.db"), UPLOAD_DIR: join(dir, "uploads"), NODE_ENV: "test", BATTLE_COUNTDOWN_MS: "50" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited, await new Response(proc.stderr).text()).toBe(0);
    const r = JSON.parse(out.trim().split("\n").pop()!);

    expect(r.draftForGuest).toEqual({ ok: false, error: "NO_LESSONS" });
    expect(r.byInstance).toBe(true);
    expect(r.joinB).toBe(true);
    expect(r.joinLinked).toBe(true);
    expect(r.players).toEqual([
      ["discord:111", true],
      ["discord:222", true],
      ["u-linked", false],
    ]);
    expect(r.answerInLobby).toEqual({ ok: false, error: "NOT_PLAYING" });
    expect(r.notInRoom).toEqual({ ok: false, error: "NOT_IN_ROOM" });
    expect(r.badShape).toEqual({ ok: false, error: "BAD_MESSAGE" });
    expect(r.right).toBe(true);
    expect(r.twice).toEqual({ ok: false, error: "ALREADY_ANSWERED" });
    expect(r.wrong).toEqual({ ok: true, correct: false, points: 0 });
    expect(r.revealedAtOnce).toBe(true);
    expect(r.question0).toBe("l");
    expect(r.seenEnd).toBe(true);
    expect(r.sinkGotEnd).toBe(true);
    expect(r.ended).toBe("ended");
    expect(r.instanceAfterEnd).toBeNull();
    expect(r.attempts).toEqual(["u-linked"]);
    expect(r.xp).toBe(true);
    expect(r.guestXp).toBe(0);
    expect(r.hostNotPlayer).toBe(0);
    expect(r.closed).toEqual(["bot"]);
    expect(r.secondGone).toBe(true);
    expect(r.plainDuration).toBe(20_000);
    expect(r.readingDuration).toBe(14_000);
    expect(r.readingAsked).toEqual([0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

// Runs tests/fixtures/discord-board-check.ts: the Discord board through a game, then Stop.
test("discord battle board: the host can stop it during questions and reveals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wr-discord-board-"));
  try {
    const proc = Bun.spawn(["bun", join(import.meta.dir, "fixtures/discord-board-check.ts")], {
      env: { ...process.env, DATABASE_PATH: join(dir, "app.db"), UPLOAD_DIR: join(dir, "uploads"), NODE_ENV: "test", BATTLE_COUNTDOWN_MS: "50" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited, await new Response(proc.stderr).text()).toBe(0);
    const r = JSON.parse(out.trim().split("\n").pop()!);
    expect(r).toEqual({ questionHasStop: true, revealHasStop: true, playerRefused: true, hostStopped: true, defaultSeconds: 30 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
