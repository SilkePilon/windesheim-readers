import { describe, expect, mock, test } from "bun:test";
import { renderToString } from "react-dom/server";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import nl from "../src/locales/nl";
import type { Me } from "../src/lib/types";

const me = {
  user: { id: "u", email: "nieuw@student.windesheim.nl", name: "Nieuw", nickname: null, displayName: "Nieuw", role: "user", showOnLeaderboard: true, locale: null },
  stats: { xp: 0, level: 1, intoLevel: 0, levelSize: 100, progress: 0, streak: 0, longestStreak: 0, activeToday: false, todayXp: 0, weekXp: 0, due: 0 },
  badges: [],
  quests: [],
} satisfies Me;

mock.module("../src/lib/i18n", () => ({ default: i18next.createInstance(), setLocale: () => {}, ensureLocale: async () => {} }));
mock.module("../src/lib/auth-client", () => ({ authClient: { signOut: async () => {} } }));
// The install store has no server snapshot; the profile only needs "not installable".
const realInstall = await import("../src/lib/install");
mock.module("../src/lib/install", () => ({ ...realInstall, useInstall: () => ({ platform: "installed" }) }));
const real = await import("../src/lib/queries");
mock.module("../src/lib/queries", () => ({
  ...real,
  useMe: () => ({ data: me }),
  useProfileStats: () => ({ data: undefined }),
  useBadges: () => ({ data: [] }),
  useInvalidateProgress: () => () => {},
}));
const { default: ProfilePage } = await import("../src/pages/profile");
const { mainWidth } = await import("../src/components/app-layout");

async function render() {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({ resources: { nl: { translation: nl } }, lng: "nl", interpolation: { escapeValue: false }, returnObjects: true });
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

describe("ProfilePage", () => {
  test("a brand-new user renders: empty badges line, the account card, no 'almost there'", async () => {
    const html = await render();
    expect(html).toContain(nl.profile.noBadgesYet);
    expect(html).toContain(nl.profile.account);
    expect(html).not.toContain(nl.profile.almostThere);
  });

  // The left column is ~1,000px tall: as a capped inner scroll box it hid the account card
  // below the fold on common laptop screens.
  test("the profile column never becomes an inner scroll box", async () => {
    const html = await render();
    expect(html).not.toMatch(/lg:overflow-y-auto/);
    expect(html).not.toMatch(/lg:max-h-/);
  });
});

test("the profile page gets the wide desktop width", () => {
  expect(mainWidth("/profile")).toBe("max-w-6xl");
  expect(mainWidth("/profile/")).toBe("max-w-6xl");
  expect(mainWidth("/lesson/x")).toBe("max-w-5xl");
  expect(mainWidth("/")).toBe("max-w-7xl");
});
