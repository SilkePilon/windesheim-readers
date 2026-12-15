import { describe, expect, test } from "bun:test";
import { BADGE_IDS, type BadgeId } from "../shared/badges";
import { nearlyThere, recentBadges } from "../src/lib/badge-showcase";
import type { BadgeStatus } from "../src/lib/types";

const ids = BADGE_IDS as BadgeId[];
const earned = (i: number, day: number): BadgeStatus => ({ id: ids[i]!, earnedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z` });
const locked = (i: number, value?: number, target?: number): BadgeStatus => ({
  id: ids[i]!,
  earnedAt: null,
  ...(target != null && { progress: { value: value ?? 0, target } }),
});

describe("recentBadges", () => {
  test("the 6 newest earned badges, newest first, never a locked one", () => {
    const list = [earned(0, 3), earned(1, 9), locked(2, 1, 2), earned(3, 1), earned(4, 7), earned(5, 5), earned(6, 8), earned(7, 2), earned(8, 6)];
    expect(recentBadges(list).map((b) => b.id)).toEqual([ids[1], ids[6], ids[4], ids[8], ids[5], ids[0]]);
  });

  test("nothing earned: empty", () => {
    expect(recentBadges([])).toEqual([]);
    expect(recentBadges([locked(0, 1, 3)])).toEqual([]);
  });
});

describe("nearlyThere", () => {
  test("the 3 locked badges closest to done; 0-progress and earned ones left out", () => {
    const list = [locked(0, 2, 3), locked(1, 0, 50), earned(2, 1), locked(3, 9, 10), locked(4, 1, 10), locked(5, 5, 7), locked(6)];
    expect(nearlyThere(list).map((b) => b.id)).toEqual([ids[3], ids[5], ids[0]]);
  });

  test("ties keep the list order (the API sends catalogue order)", () => {
    expect(nearlyThere([locked(4, 1, 2), locked(2, 2, 4)]).map((b) => b.id)).toEqual([ids[4], ids[2]]);
  });

  test("everything earned: empty", () => {
    expect(nearlyThere([earned(0, 1), earned(1, 2)])).toEqual([]);
  });
});
