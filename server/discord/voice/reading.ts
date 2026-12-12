// How long the bot needs to read a battle question aloud in the call, so its answer time can
// start after the reading. Measured from the spoken MP3 once it exists, estimated before that.

/** The "question" chime before the reading, and a breath after it. */
const LEAD_MS = 1_500;
/** A calm text-to-speech pace: about 2.5 words a second (long Dutch words take longer). */
const WORDS_PER_SECOND = 2.5;

/**
 * Extra time for one question. `spokenMs` is the length of its MP3: null when there is no
 * speech (TTS failed), undefined while it is still being made.
 */
export function readingMs(spokenMs: number | null | undefined, text: string): number {
  if (spokenMs === null) return 0;
  if (spokenMs !== undefined) return Math.round(spokenMs) + LEAD_MS;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.round((words / WORDS_PER_SECOND) * 1000) + LEAD_MS;
}
