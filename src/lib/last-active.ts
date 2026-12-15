/** "vandaag", "gisteren", "5 dagen geleden"; a date from 30 days back. */
export function lastActiveText(at: number, lang: string, now = Date.now()) {
  const day = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  const days = Math.max(0, day(now) - day(at));
  if (days >= 30) return new Date(at).toLocaleDateString(lang);
  return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-days, "day");
}
