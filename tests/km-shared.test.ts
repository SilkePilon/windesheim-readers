import { expect, test, describe } from "bun:test";
import {
  ACTIVITIES,
  ACTIVITY_NAME,
  ACTIVITY_SHORT,
  BAND_COLOR,
  dailyFactor,
  isKmQuestion,
  kmBand,
  pickActiveKm,
  subjectCode,
  weakCells,
} from "../shared/km";

describe("km shared rules", () => {
  test("activities and labels", () => {
    expect(ACTIVITIES).toHaveLength(5);
    expect(ACTIVITY_NAME.manage_control).toBe("Manage & Control");
    expect(ACTIVITY_SHORT.analyseren).toBe("Ana");
    expect(ACTIVITY_SHORT.manage_control).toBe("M&C");
    expect(BAND_COLOR.top).toBe("rgb(33,175,132)");
  });

  test("kmBand", () => {
    expect(kmBand(0, 0)).toBe("none");
    expect(kmBand(3, 5)).toBe("low");
    expect(kmBand(5, 7)).toBe("mid");
    expect(kmBand(17, 22)).toBe("good");
    expect(kmBand(7, 8)).toBe("great");
    expect(kmBand(2, 2)).toBe("top");
    expect(kmBand(0, 3)).toBe("low");
    expect(kmBand(3, 4)).toBe("good");
  });

  test("isKmQuestion", () => {
    expect(isKmQuestion("mc", { type: "mc", options: [1, 2, 3, 4] })).toBe(true);
    expect(isKmQuestion("mc", { type: "mc", options: [1, 2, 3] })).toBe(false);
    expect(isKmQuestion("tf", { type: "tf" })).toBe(false);
    expect(isKmQuestion("mc", { type: "tf", options: [1, 2, 3, 4] })).toBe(false);
  });

  test("pickActiveKm", () => {
    const D = 86_400_000;
    const now = 100 * D;
    const km = (id: string, days: number) => ({ id, date: now + days * D });
    expect(pickActiveKm([km("a", -1), km("b", 3), km("c", 10)], now)?.id).toBe("b");
    expect(pickActiveKm([km("a", -5), km("b", -1)], now)?.id).toBe("b");
    expect(pickActiveKm([], now)).toBeNull();
    expect(pickActiveKm([km("a", -1), km("t", 0)], now)?.id).toBe("t");
  });

  test("weakCells", () => {
    const cells = [
      { key: "a", correct: 1, total: 4 },
      { key: "b", correct: 2, total: 4 },
      { key: "c", correct: 4, total: 4 },
      { key: "d", correct: 0, total: 1 },
      { key: "e", correct: 3, total: 4 },
      { key: "f", correct: 0, total: 5 },
    ];
    expect(weakCells(cells, 2)).toEqual(["f", "a", "b"]);
    expect(weakCells(cells, 2, 2)).toEqual(["f", "a"]);
    expect(weakCells(cells, 1)).not.toContain("e");
    expect(weakCells(cells, 1)).not.toContain("c");
  });

  test("dailyFactor", () => {
    expect(dailyFactor(99)).toBe(1);
    expect(dailyFactor(100)).toBe(0.1);
  });

  test("subjectCode", () => {
    expect(subjectCode("Infrastructuur")).toBe("IN");
    expect(subjectCode("Gebruikersinteractie")).toBe("GI");
    expect(subjectCode("Software")).toBe("SO");
    expect(subjectCode("Organisatieprocessen")).toBe("OP");
    expect(subjectCode("Hardware Interfacing")).toBe("HI");
    expect(subjectCode(" software ")).toBe("SO");
    expect(subjectCode("Wiskunde")).toBe("WI");
  });
});
