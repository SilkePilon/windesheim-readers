// Shortening text for Discord: message text, labels and alt text all clip the same way.

/** `s` cut to at most `n` characters; an ellipsis marks the cut (never half an emoji). */
export function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  let end = Math.max(0, n - 1);
  // Don't keep the first half of a surrogate pair (an emoji) without its second half.
  if (end > 0 && /[\uD800-\uDBFF]/.test(s[end - 1]!)) end--;
  return `${s.slice(0, end).trimEnd()}…`;
}
