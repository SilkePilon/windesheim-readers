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
import { loginReturnPath, returnPath } from "../src/lib/return-path";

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
const { default: DiscordRolesPage } = await import("../src/pages/discord-roles");
const { default: DiscordConnectedPage } = await import("../src/pages/discord-connected");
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
  roles: {
    metadata: true,
    verificationUrl: null,
    expectedVerificationUrl: "https://readers.example.org/discord/roles",
    redirectUri: "https://readers.example.org/api/discord/oauth/callback",
    redirectRegistered: false,
    connected: 2,
  },
  oauthReady: false,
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
  test("the Linked Roles card: the redirect URL to copy, its state and the how-to", async () => {
    const html = render(<AdminDiscordPage />, await i18nFor("nl"), (qc) => qc.setQueryData(discordKeys.admin, view));
    expect(html).toContain("https://readers.example.org/api/discord/oauth/callback");
    expect(html).toContain('aria-label="https://readers.example.org/api/discord/oauth/callback kopiëren"');
    expect(html).toContain("Developer Portal → OAuth2 → Redirects");
    expect(html).toContain("Nog niet toegevoegd");
    expect(html).toContain("Level ≥ 5");
    const done = { ...view, roles: { ...view.roles, verificationUrl: view.roles.expectedVerificationUrl, redirectRegistered: true }, oauthReady: true };
    const ok = render(<AdminDiscordPage />, await i18nFor("en"), (qc) => qc.setQueryData(discordKeys.admin, done));
    expect(ok).not.toContain("Not added yet");
    expect(ok).not.toMatch(/admin\.discordBot\./);
  });
  test("never writes the abbreviation KM in copy", () => {
    const all = JSON.stringify([
      nl.admin.discordBot,
      nl.discordLink,
      nl.discordRoles,
      nl.discordConnected,
      nl.profile.discord,
      en.admin.discordBot,
      en.discordLink,
      en.discordRoles,
      en.discordConnected,
      en.profile.discord,
    ]);
    expect(all).not.toMatch(/\bKM\b/);
  });
});

describe("profile discord card", () => {
  const card = async (me?: MeDiscord) => render(<DiscordCard />, await i18nFor("nl"), (qc) => me && qc.setQueryData(discordKeys.me, me));
  test("linked: name and unlink", async () => {
    const html = await card({ linked: { discordName: "silke_dc", linkedAt: now }, botOnline: true, invite: null, roles: true, oauthReady: true });
    expect(html).toContain("silke_dc");
    expect(html).toContain("Ontkoppelen");
  });
  test("not linked: how to link, with the invite", async () => {
    const html = await card({ linked: null, botOnline: true, invite: "https://discord.com/oauth2/authorize?x", roles: false, oauthReady: false });
    expect(html).toContain("/link");
    expect(html).toContain("https://discord.com/oauth2/authorize?x");
  });
  test('"Koppel met Discord" only when one-click linking is set up', async () => {
    const on = await card({ linked: null, botOnline: true, invite: null, roles: false, oauthReady: true });
    expect(on).toContain("Koppel met Discord");
    expect(on).toContain('href="/api/discord/oauth/start?intent=link"');
    expect(on).toContain("/link");
    const off = await card({ linked: null, botOnline: true, invite: null, roles: false, oauthReady: false });
    expect(off).not.toContain("Koppel met Discord");
    expect(off).not.toContain("/api/discord/oauth/start");
  });
  test('linked without roles: "Rollen aanzetten"', async () => {
    const linked = { discordName: "silke_dc", linkedAt: now };
    const off = await card({ linked, botOnline: true, invite: null, roles: false, oauthReady: true });
    expect(off).toContain("Rollen aanzetten");
    expect(off).toContain('href="/api/discord/oauth/start?intent=roles"');
    expect(await card({ linked, botOnline: true, invite: null, roles: true, oauthReady: true })).not.toContain("Rollen aanzetten");
    expect(await card({ linked, botOnline: true, invite: null, roles: false, oauthReady: false })).not.toContain("Rollen aanzetten");
  });
  test("hidden until it has loaded, and when the bot isn't set up and nothing is linked", async () => {
    expect(await card()).toBe("");
    expect(await card({ linked: null, botOnline: false, invite: null, roles: false, oauthReady: false })).toBe("");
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

describe("discord connected page", () => {
  // Public: a visitor who logged out in between still gets the message (no app shell then).
  const page = async (search: string, lng: "nl" | "en" = "nl") =>
    render(<DiscordConnectedPage />, await i18nFor(lng), (qc) => qc.setQueryData(qk.me, null), `/discord/connected${search}`);
  test("/discord/connected renders the ok, taken and error texts", async () => {
    const roles = await page("?status=ok&intent=roles&from=discord");
    expect(roles).toContain("Rollen staan aan!");
    expect(roles).toContain("Ga terug naar Discord");
    // The check sits on the success colour with its own text colour, like every other tile.
    expect(roles).toContain("bg-success text-success-foreground");
    expect(roles).not.toContain("text-white");
    const link = await page("?status=ok&intent=link");
    expect(link).toContain("Discord gekoppeld!");
    expect(link).toContain('href="/profile"');
    const taken = await page("?status=taken");
    expect(taken).toContain("Dit Discord-account is al gekoppeld");
    expect(taken).not.toContain("Rollen staan aan!");
    const error = await page("?status=error");
    expect(error).toContain("Koppelen lukte niet");
    expect(error).toContain('href="/discord/roles"');
    expect(await page("?status=cancelled")).toContain("Niet gekoppeld");
    expect(await page("?status=expired")).toContain("Deze koppeling is verlopen");
    // Anything else is an error, never a blank page.
    expect(await page("?status=<b>")).toContain("Koppelen lukte niet");
    for (const s of ["ok&intent=roles", "ok&intent=link&name=Anna", "taken", "cancelled", "expired", "error", "unavailable"]) {
      expect(await page(`?status=${s}`, "en")).not.toMatch(/discordConnected\./);
    }
  });
  test('"go back to Discord" only after a flow that came from Discord', async () => {
    expect(await page("?status=ok&intent=roles&from=discord", "en")).toContain("Head back to Discord");
    // Started on the profile page: the same tab, there is nothing to go back to.
    expect(await page("?status=ok&intent=roles")).not.toContain("Ga terug naar Discord");
    expect(await page("?status=ok&intent=link")).not.toContain("Ga terug naar Discord");
    expect(await page("?status=ok&intent=link", "en")).not.toContain("Head back to Discord");
  });
  test("the success page names the linked Discord account, as text", async () => {
    expect(await page("?status=ok&intent=link&name=Anna+D")).toContain("Gekoppeld met Anna D");
    expect(await page("?status=ok&intent=roles&name=Anna", "en")).toContain("Linked to Anna");
    const html = await page(`?status=ok&intent=roles&name=${encodeURIComponent("<b>x</b>")}`);
    expect(html).toContain("Gekoppeld met &lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>x</b>");
    const long = await page(`?status=ok&intent=roles&name=${"a".repeat(200)}`);
    expect(long).toContain("a".repeat(40));
    expect(long).not.toContain("a".repeat(41));
    expect(await page("?status=ok&intent=link")).not.toContain("Gekoppeld met");
  });
  test('"Opnieuw proberen" retries the same flow (link or roles)', async () => {
    const link = await page("?status=error&intent=link");
    expect(link).toContain('href="/api/discord/oauth/start?intent=link"');
    expect(link).not.toContain('href="/discord/roles"');
    expect(await page("?status=cancelled&intent=link")).toContain('href="/api/discord/oauth/start?intent=link"');
    // Roles from Discord: through the Linked Roles page again, which marks the flow as from Discord.
    expect(await page("?status=expired&intent=roles&from=discord")).toContain('href="/discord/roles"');
    // Roles from the profile: like the profile's button, so the result page doesn't say "go back to Discord".
    const profile = await page("?status=expired&intent=roles");
    expect(profile).toContain('href="/api/discord/oauth/start?intent=roles"');
    expect(profile).not.toContain('href="/discord/roles"');
  });
  test("unavailable: one-click linking isn't set up yet, nothing to retry", async () => {
    const html = await page("?status=unavailable&intent=link");
    expect(html).toContain("Koppelen met Discord staat nog uit");
    expect(html).not.toContain("/api/discord/oauth/start");
    expect(html).not.toContain('href="/discord/roles"');
    expect(html).toContain('href="/profile"');
  });
});

describe("discord roles page", () => {
  test("explains when the site's admin hasn't finished the setup", async () => {
    const html = render(
      <DiscordRolesPage />,
      await i18nFor("nl"),
      (qc) => qc.setQueryData(discordKeys.me, { linked: null, botOnline: true, invite: null, roles: false, oauthReady: false }),
      "/discord/roles",
    );
    expect(html).toContain("De beheerder van de site moet het koppelen met Discord nog afmaken");
    expect(html).not.toContain("/api/discord/oauth/start");
  });
  test("when it's set up: on its way to Discord, with a link in case the browser doesn't go", async () => {
    const html = render(
      <DiscordRolesPage />,
      await i18nFor("en"),
      (qc) => qc.setQueryData(discordKeys.me, { linked: null, botOnline: true, invite: null, roles: false, oauthReady: true }),
      "/discord/roles",
    );
    // Discord opens this page: the flow is marked, so the result page says to go back there.
    expect(html).toContain('href="/api/discord/oauth/start?intent=roles&amp;from=discord"');
    expect(html).not.toMatch(/discordRoles\./);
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
    // Browsers read a backslash as a slash, and drop tabs and newlines from URLs.
    expect(returnPath({ from: "/\\evil.example" })).toBe("/");
    expect(returnPath({ from: "/\t/evil.example" })).toBe("/");
    expect(returnPath(null)).toBe("/");
  });
  test("login also returns to ?from= (a redirect from the server), with the same checks", () => {
    const q = (s: string) => new URLSearchParams(s);
    expect(loginReturnPath(null, q("from=%2Fprofile"))).toBe("/profile");
    expect(loginReturnPath(undefined, q("from=%2Fdiscord%2Froles"))).toBe("/discord/roles");
    // RequireAuth's router state comes first.
    expect(loginReturnPath({ from: "/discord/link?code=ABCD-EFGH" }, q("from=%2Fprofile"))).toBe("/discord/link?code=ABCD-EFGH");
    for (const bad of ["//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "https://evil.example", "javascript:alert(1)", "/login", ""]) {
      expect(loginReturnPath(null, q(`from=${encodeURIComponent(bad)}`))).toBe("/");
    }
    expect(loginReturnPath(null, q(""))).toBe("/");
    // Never a raw API URL, nor the OAuth result page (the server's /start refuses those too).
    // Also spelled so that the browser or the server reads it as one (dot segments, escapes).
    for (const bad of ["/api/me/discord", "/api", "/api?x=1", "/api/discord/oauth/start?intent=roles", "/discord/connected?status=ok&intent=roles", "/discord/connected", "/./api/me/discord", "/x/../api/me", "/%61pi/me/discord", "/API/me/discord", "/discord/%63onnected?status=ok"]) {
      expect(loginReturnPath(null, q(`from=${encodeURIComponent(bad)}`))).toBe("/");
      expect(returnPath({ from: bad })).toBe("/");
    }
    // Pages that only start the same way are fine.
    expect(loginReturnPath(null, q("from=%2Fapiary"))).toBe("/apiary");
    expect(loginReturnPath(null, q("from=%2Fdiscord%2Froles"))).toBe("/discord/roles");
  });
});
