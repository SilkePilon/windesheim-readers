/** Index of the next card, wrapping around at the end (KM5 behaviour). `dir` -1 goes back. */
export function deckNext(length: number, index: number, dir: 1 | -1 = 1): number {
  if (length <= 0) return 0;
  return (((index + dir) % length) + length) % length;
}
