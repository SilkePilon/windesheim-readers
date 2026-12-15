import { describe, expect, mock, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import nl from "../src/locales/nl";
import type { Me, ProfileOverview } from "../src/lib/types";

mock.module("../src/lib/i18n", () => ({ default: i18next.createInstance(), setLocale: () => {}, ensureLocale: async () => {} }));
const { WeekCard } = await import("../src/components/profile/week-card");
const { ProfileCard } = await import("../src/components/profile/profile-card");

async function render(node: ReactNode) {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({ resources: { nl: { translation: nl } }, lng: "nl", interpolation: { escapeValue: false }, returnObjects: true });
  return renderToString(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
}

const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

describe("WeekCard", () => {
  const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  const data: ProfileOverview = {
    today: "2026-12-17",
    week: days.map((day, i) => ({ day, xp: [120, 0, 80, 40, 0, 0, 0][i]! })),
    stats: { cards: 0, quizzes: 0, masteredLessons: 0 },
  };

  test("seven days: studied, missed and still to come, with today marked", async () => {
    const html = await render(<WeekCard data={data} streak={9} weekXp={240} />);
    expect(count(html, /role="listitem"/g)).toBe(7);
    expect(count(html, /data-state="done"/g)).toBe(3);
    expect(count(html, /data-state="missed"/g)).toBe(1);
    expect(count(html, /data-state="future"/g)).toBe(3);
    expect(count(html, /data-today/g)).toBe(1);
    expect(html).toContain("3 van 7 dagen gestudeerd");
    expect(html).toContain("240 XP deze week");
    for (const d of ["ma", "di", "wo", "do", "vr", "za", "zo"]) expect(html).toContain(`>${d}<`);
  });

  test("a 1-day streak reads as one day, not 'dagen'", async () => {
    const html = await render(<WeekCard data={data} streak={1} weekXp={240} />);
    expect(html).toContain("1 dag streak");
    expect(await render(<WeekCard data={data} streak={9} weekXp={240} />)).toContain("9 dagen streak");
  });

  test("loading: seven placeholders, no numbers", async () => {
    const html = await render(<WeekCard data={undefined} streak={0} weekXp={0} />);
    expect(count(html, /data-state=/g)).toBe(0);
    expect(html).not.toContain("van 7 dagen");
  });
});

describe("ProfileCard", () => {
  test("name, level title and progress to the next level", async () => {
    const me = {
      user: { id: "u", email: "u@student.windesheim.nl", name: "Sam", nickname: null, displayName: "Sam Jansen", role: "user", showOnLeaderboard: true, locale: null },
      stats: { xp: 4820, level: 12, intoLevel: 340, levelSize: 600, progress: 340 / 600, streak: 9, longestStreak: 23, activeToday: true, todayXp: 40, weekXp: 240, due: 0 },
      badges: [],
      quests: [],
    } satisfies Me;
    const html = await render(<ProfileCard me={me} />);
    expect(html).toContain("Sam Jansen");
    expect(html).toContain("Naar level 13");
    expect(html).toContain("340 / 600 XP");
  });
});
