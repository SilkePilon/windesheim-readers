const TZ = "Europe/Amsterdam";

const PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23",
});
const DAY = new Intl.DateTimeFormat("nl-NL", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" });
const DAY_KEY = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

function offsetMs(at: number) {
  const p: Record<string, number> = {};
  for (const x of PARTS.formatToParts(new Date(at))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}

/** ms of 00:00 Europe/Amsterdam on the day `yyyy-mm-dd` (an `<input type="date">` value). */
export function amsterdamMidnight(yyyyMmDd: string): number {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  const utc = Date.UTC(y!, m! - 1, d!);
  // Offset at the target midnight: transitions happen at 01:00 UTC, so the offset just before is right.
  return utc - offsetMs(utc - 3600e3);
}

/** "2026-12-06" for an instant, in Amsterdam time (the value for an `<input type="date">`). */
export const amsterdamDayKey = (ms: number) => DAY_KEY.format(new Date(ms));

export const formatKmDate = (ms: number) => DAY.format(new Date(ms));
