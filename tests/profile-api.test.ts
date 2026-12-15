import { describe, expect, test } from "bun:test";
import { db, runMigrations, schema } from "../server/db";
import { dayKey } from "../server/lib/time";
import { bucketWeek, profileOverview, weekDays } from "../server/lib/profile";

runMigrations();

describe("weekDays", () => {
  test("Monday to Sunday of the week containing the day", () => {
    expect(weekDays("2026-12-17")).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(weekDays("2026-12-14")[0]).toBe("2026-12-14");
  });

  test("a Sunday (the DST change day) belongs to the week before", () => {
    expect(weekDays("2026-03-29")).toEqual(["2026-03-23", "2026-03-24", "2026-03-25", "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29"]);
  });
});

describe("bucketWeek", () => {
  test("sums XP per Amsterdam day: 23:30 UTC on 29 March is Monday 30 March there", () => {
    const week = bucketWeek(
      [
        { createdAt: new Date("2026-03-29T23:30:00Z"), amount: 5 },
        { createdAt: new Date("2026-03-30T10:00:00Z"), amount: 7 },
      ],
      "2026-03-31",
    );
    expect(week).toHaveLength(7);
    expect(week[0]).toEqual({ day: "2026-03-30", xp: 12 });
  });

  test("no events: seven days at 0", () => {
    const week = bucketWeek([], "2026-12-17");
    expect(week).toHaveLength(7);
    expect(week.every((d) => d.xp === 0)).toBe(true);
  });
});

describe("profileOverview", () => {
  test("a fresh user: zero counts, today and a full week", async () => {
    db.insert(schema.user).values({ id: "prof-fresh", name: "f", email: "prof-fresh@student.windesheim.nl" }).run();
    const r = await profileOverview("prof-fresh");
    expect(r.stats).toEqual({ cards: 0, quizzes: 0, masteredLessons: 0 });
    expect(r.today).toBe(dayKey());
    expect(r.week).toHaveLength(7);
    expect(r.week.some((d) => d.day === r.today)).toBe(true);
  });

  // On Sunday 25 Oct 2026 (after the clocks went back) Monday 19 Oct 00:30 Amsterdam is 18 Oct 22:30Z.
  // startOfWeek() uses Sunday's offset (+1h) and would start the week at 23:00Z, dropping it.
  test("autumn DST week: XP in Monday's first hour still counts", async () => {
    db.insert(schema.user).values({ id: "prof-dst", name: "d", email: "prof-dst@student.windesheim.nl" }).run();
    db.insert(schema.xpEvent).values({ id: "prof-dst-x", userId: "prof-dst", amount: 9, reason: "card", createdAt: new Date("2026-10-18T22:30:00Z") }).run();
    const r = await profileOverview("prof-dst", new Date("2026-10-25T12:00:00Z"));
    expect(r.today).toBe("2026-10-25");
    expect(r.week[0]).toEqual({ day: "2026-10-19", xp: 9 });
  });

  test("card reviews count and land on today", async () => {
    db.insert(schema.user).values({ id: "prof-cards", name: "c", email: "prof-cards@student.windesheim.nl" }).run();
    for (const [i, amount] of [3, 4, 5].entries())
      db.insert(schema.xpEvent).values({ id: `prof-x${i}`, userId: "prof-cards", amount, reason: "card" }).run();
    const r = await profileOverview("prof-cards");
    expect(r.stats.cards).toBe(3);
    expect(r.week.find((d) => d.day === r.today)?.xp).toBe(12);
  });
});
