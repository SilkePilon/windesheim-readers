import { describe, expect, test } from "bun:test";
import { lastActiveText } from "../src/lib/last-active";

describe("lastActiveText", () => {
  const now = new Date(2026, 11, 15, 14, 0).getTime();
  test("relative days, then a date", () => {
    expect(lastActiveText(new Date(2026, 11, 15, 9, 0).getTime(), "nl", now)).toBe("vandaag");
    expect(lastActiveText(new Date(2026, 11, 14, 23, 0).getTime(), "nl", now)).toBe("gisteren");
    expect(lastActiveText(new Date(2026, 11, 10, 12, 0).getTime(), "en", now)).toBe("5 days ago");
    expect(lastActiveText(new Date(2026, 9, 1, 12, 0).getTime(), "nl", now)).toBe(new Date(2026, 9, 1).toLocaleDateString("nl"));
  });
});
