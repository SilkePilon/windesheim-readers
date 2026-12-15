import { describe, expect, test } from "bun:test";
import { lastActiveText } from "../src/lib/last-active";

describe("lastActiveText", () => {
  // 15 Dec 2026 14:00 in Amsterdam (CET, UTC+1).
  const now = Date.UTC(2026, 11, 15, 13, 0);
  test("relative Amsterdam days, then a date", () => {
    expect(lastActiveText(Date.UTC(2026, 11, 15, 8, 0), "nl", now)).toBe("vandaag");
    expect(lastActiveText(Date.UTC(2026, 11, 14, 22, 0), "nl", now)).toBe("gisteren");
    expect(lastActiveText(Date.UTC(2026, 11, 10, 11, 0), "en", now)).toBe("5 days ago");
    expect(lastActiveText(Date.UTC(2026, 9, 1, 11, 0), "nl", now)).toBe("1-10-2026");
  });

  test("Amsterdam midnight counts as that Amsterdam day, whatever the browser's timezone", () => {
    // 23:00Z on 14 Dec is 00:00 on 15 Dec in Amsterdam: today, although it's still the 14th in UTC.
    expect(lastActiveText(Date.UTC(2026, 11, 14, 23, 0), "nl", now)).toBe("vandaag");
  });
});
