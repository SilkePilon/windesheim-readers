// Which badges the profile's showcase shows: the newest earned ones and the locked ones closest to done.
import type { BadgeStatus } from "./types";

/** Earned badges, newest first. */
export function recentBadges(list: BadgeStatus[], n = 6): BadgeStatus[] {
  return list
    .filter((b) => b.earnedAt)
    .sort((a, b) => Date.parse(b.earnedAt!) - Date.parse(a.earnedAt!))
    .slice(0, n);
}

/** Locked badges with some progress, closest to done first; ties keep the list order. */
export function nearlyThere(list: BadgeStatus[], n = 3): BadgeStatus[] {
  const share = (b: BadgeStatus) => b.progress!.value / b.progress!.target;
  return list
    .filter((b) => !b.earnedAt && b.progress && b.progress.value > 0)
    .sort((a, b) => share(b) - share(a))
    .slice(0, n);
}
