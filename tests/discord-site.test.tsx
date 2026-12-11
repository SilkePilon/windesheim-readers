import { afterAll, describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import nl from "../src/locales/nl";
import en from "../src/locales/en";
import AdminDiscordPage from "../src/pages/admin/discord";
import { DiscordCard } from "../src/components/discord-card";
import { discordKeys, fillDays, formatLinkCode, isLinkCode, normalizeLinkCode, type AdminDiscordView, type MeDiscord } from "../src/lib/discord";
import { returnPath } from "../src/lib/return-path";

// The link page reads the logged-in user (lib/queries → lib/i18n), which wants a browser language
// and <html lang>: just enough of both for bun test (no DOM).
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const hadDocument = typeof document !== "undefined";
if (!globalThis.navigator?.language) Object.defineProperty(globalThis, "navigator", { value: { ...globalThis.navigator, language: "nl" }, configurable: true });
if (!hadDocument) Object.defineProperty(globalThis, "document", { value: { documentElement: {} }, configurable: true });
afterAll(() => {
  if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
  if (!hadDocument) delete (globalThis as { document?: unknown }).document;
});
const { default: DiscordLinkPage } = await import("../src/pages/discord-link");
const { qk } = await import("../src/lib/queries");

async function i18nFor(lng: "nl" | "en") {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({
    resources: { nl: { translation: nl }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

const now = Date.now();
const view: AdminDiscordView = {
  config: { enabled: true, clientId: "123456789012345678", hasToken: true, hasClientSecret: false, tokenFromEnv: false },
  status: { state: "error", error: "INVALID_TOKEN", since: now, readyAt: null, user: null, nextRetryAt: null, ping: null, guilds: 0 },
  invite: "https://discord.com/oauth2/authorize?client_id=123456789012345678",
  activity: { ready: false, urlMappings: [{ prefix: "/", target: "example.org/activity" }] },
  tts: false,
  linked: 3,
  guilds: [
    {
      guildId: "111111111111111111",
      name: "PvB Studiegroep",
      icon: null,
      active: true,
      joinedAt: now,
      settings: { readerIds: [], dailyChannelId: null, dailyHour: 9, locale: "nl", checkpoints: true, voice: true, speak: true },
      members: 42,
    },
  ],
  readers: [{ id: "r1", title: "Organisatieprocessen" }],
  live: {
    battles: [{ code: "482913", guildId: "111111111111111111", channelId: "2", voiceChannelId: null, title: "Week 3", state: "lobby", players: 4, hostName: "Docent" }],
    listens: [{ guildId: "111111111111111111", voiceChannelId: "3", title: "Aflevering 2", chapter: 2, chapters: 5, paused: true }],
    voices: [],
  },
  stats: {
    perGuild: [
      { guildId: "111111111111111111", kind: "quiz", n: 7 },
      { guildId: null, kind: "link", n: 1 },
    ],
    perDay: [{ day: new Date(now).toISOString().slice(0, 10), n: 5 }],
  },
  events: [
    { id: 1, guildId: "111111111111111111", discordUserId: "9", kind: "quiz", detail: { correct: 3, max: 5, linked: false }, createdAt: now },
    { id: 2, guildId: null, discordUserId: "9", kind: "link", detail: null, createdAt: now },
  ],
  errors: [{ at: now, where: "login", message: "TokenInvalid: An invalid token was provided." }],
};

function render(ui: React.ReactNode, i18n: Awaited<ReturnType<typeof i18nFor>>, seed: (qc: QueryClient) => void, url = "/") {
  const qc = new QueryClient();
  seed(qc);
  return renderToString(
    <QueryClientProvider client={qc}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

describe("admin discord page", () => {
  for (const lng of ["nl", "en"] as const) {
    test(`renders every section without missing copy (${lng})`, async () => {
      const html = render(<AdminDiscordPage />, await i18nFor(lng), (qc) => qc.setQueryData(discordKeys.admin, view));
      // A missing key renders as its path.
      expect(html).not.toMatch(/admin\.discordBot\./);
      expect(html).toContain("PvB Studiegroep");
      expect(html).toContain("482913");
      expect(html).toContain("TokenInvalid");
      expect(html).toContain(lng === "nl" ? "Discord weigert dit token" : "Discord refuses this token");
      // Secrets are never prefilled.
      expect(html).not.toMatch(/type="password"[^>]*value="[^"]/);
    });
  }
  test("the setup checklist is open (with the URL mappings) until the bot is set up", async () => {
    const fresh = { ...view, config: { ...view.config, hasToken: false } };
    const html = render(<AdminDiscordPage />, await i18nFor("nl"), (qc) => qc.setQueryData(discordKeys.admin, fresh));
    expect(html).toContain("example.org/activity");
  });
  test("never writes the abbreviation KM in copy", () => {
    const all = JSON.stringify([nl.admin.discordBot, nl.discordLink, nl.profile.discord, en.admin.discordBot, en.discordLink, en.profile.discord]);
    expect(all).not.toMatch(/\bKM\b/);
  });
});

describe("profile discord card", () => {
  const card = async (me: MeDiscord | null) => render(<DiscordCard />, await i18nFor("nl"), (qc) => qc.setQueryData(discordKeys.me, me));
  test("linked: name and unlink", async () => {
    const html = await card({ linked: { discordName: "silke_dc", linkedAt: now }, botOnline: true, invite: null });
    expect(html).toContain("silke_dc");
    expect(html).toContain("Ontkoppelen");
  });
  test("not linked: how to link, with the invite", async () => {
    const html = await card({ linked: null, botOnline: true, invite: "https://discord.com/oauth2/authorize?x" });
    expect(html).toContain("/link");
    expect(html).toContain("https://discord.com/oauth2/authorize?x");
  });
  test("hidden without a bot (404) or when the bot isn't set up", async () => {
    expect(await card(null)).toBe("");
    expect(await card({ linked: null, botOnline: false, invite: null })).toBe("");
  });
});

describe("discord link page", () => {
  test("asks to confirm linking the Discord name to your site name", async () => {
    const html = render(
      <DiscordLinkPage />,
      await i18nFor("nl"),
      (qc) => {
        qc.setQueryData(qk.me, { user: { displayName: "Silke" } });
        qc.setQueryData(discordKeys.link("ABCDEFGH"), { discordName: "silke_dc", expiresAt: now + 60_000 });
      },
      "/discord/link?code=abcd-efgh",
    );
    expect(html).toMatch(/silke_dc.*Silke/);
    expect(html).toContain("Koppelen");
  });
  test("without a code: a field to type it", async () => {
    const html = render(<DiscordLinkPage />, await i18nFor("en"), (qc) => qc.setQueryData(qk.me, { user: { displayName: "Silke" } }), "/discord/link");
    expect(html).toContain('placeholder="ABCD-EFGH"');
    expect(html).not.toMatch(/discordLink\./);
  });
});

describe("discord helpers", () => {
  test("link codes accept lowercase, dashes and spaces", () => {
    expect(normalizeLinkCode(" abcd-efgh ")).toBe("ABCDEFGH");
    expect(normalizeLinkCode("abcd efgh")).toBe("ABCDEFGH");
    expect(isLinkCode("ABCDEFGH")).toBe(true);
    expect(isLinkCode("ABCDEFG")).toBe(false);
    expect(formatLinkCode("ABCDEFGH")).toBe("ABCD-EFGH");
  });
  test("fillDays fills every day of the window", () => {
    const t = Date.UTC(2026, 11, 11, 12);
    const days = fillDays([{ day: "2026-12-10", n: 4 }], 3, t);
    expect(days).toEqual([
      { day: "2026-12-09", n: 0 },
      { day: "2026-12-10", n: 4 },
      { day: "2026-12-11", n: 0 },
    ]);
  });
  test("login returns only to in-app paths", () => {
    expect(returnPath({ from: "/discord/link?code=ABCD-EFGH" })).toBe("/discord/link?code=ABCD-EFGH");
    expect(returnPath({ from: "//evil.example" })).toBe("/");
    expect(returnPath({ from: "https://evil.example" })).toBe("/");
    expect(returnPath({ from: "/login" })).toBe("/");
    expect(returnPath(null)).toBe("/");
  });
});
