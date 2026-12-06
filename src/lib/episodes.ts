/** Pure helpers for the weekly audio episodes (no React or i18n). */

import type { EpisodeListItem } from "@/lib/types";

/** Same share as the server's `LISTENED_SHARE`: an episode counts as heard at 90%. */
export const EPISODE_DONE_SHARE = 0.9;

type EpisodeRow = EpisodeListItem;

/** Heard far enough to count (and to show the check). */
export const episodeDone = (ep: EpisodeRow) => ep.done ?? (ep.durationSec > 0 && ep.listenMs >= EPISODE_DONE_SHARE * ep.durationSec * 1000);

/** Where the resume bar stands (0..1); 0 when not started or done. */
export function episodeResume(ep: EpisodeRow): number {
  if (episodeDone(ep) || ep.durationSec <= 0) return 0;
  return Math.min(1, Math.max(0, ep.positionMs / (ep.durationSec * 1000)));
}

/** Whole minutes for a duration in seconds, at least 1. */
export const durationMinutes = (sec: number) => Math.max(1, Math.round(sec / 60));
