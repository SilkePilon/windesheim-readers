const TZ = "Europe/Amsterdam";

/** Days since 1970 of the Amsterdam calendar day `ms` falls on. */
function amsterdamDay(ms: number) {
  const [y, m, d] = new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ }).split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!) / 86_400_000;
}

/** "vandaag", "gisteren", "5 dagen geleden" (Amsterdam days, like the rest of the app); a date from 30 days back. */
export function lastActiveText(at: number, lang: string, now = Date.now()) {
  const days = Math.max(0, amsterdamDay(now) - amsterdamDay(at));
  if (days >= 30) return new Date(at).toLocaleDateString(lang, { timeZone: TZ });
  return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-days, "day");
}
