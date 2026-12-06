import { describe, expect, test } from "bun:test";
import { deckNext } from "../src/lib/km-cards";

describe("deckNext", () => {
  test("advances and wraps to the first card", () => {
    expect(deckNext(3, 0)).toBe(1);
    expect(deckNext(3, 2)).toBe(0);
  });
  test("goes back and wraps to the last card", () => {
    expect(deckNext(3, 1, -1)).toBe(0);
    expect(deckNext(3, 0, -1)).toBe(2);
  });
  test("single and empty decks stay at 0", () => {
    expect(deckNext(1, 0)).toBe(0);
    expect(deckNext(1, 0, -1)).toBe(0);
    expect(deckNext(0, 0)).toBe(0);
  });
});
