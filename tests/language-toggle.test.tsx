import { expect, mock, test } from "bun:test";
import { renderToString } from "react-dom/server";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import nl from "../src/locales/nl";

// src/lib/i18n touches the browser when it loads (as in study-parts.test.tsx).
mock.module("../src/lib/i18n", () => ({ default: i18next.createInstance(), setLocale: () => {}, ensureLocale: async () => {} }));
const { LanguageToggle } = await import("../src/components/language-toggle");

test("LanguageToggle: the current language is pressed and both buttons carry a flag", async () => {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({ resources: { nl: { translation: nl } }, lng: "nl", interpolation: { escapeValue: false } });
  const html = renderToString(
    <I18nextProvider i18n={i18n}>
      <LanguageToggle />
    </I18nextProvider>,
  );
  expect(html).toMatch(/aria-pressed="true"[^>]*>.*?Nederlands/);
  expect(html).toMatch(/aria-pressed="false"[^>]*>.*?English/);
  expect(html.match(/<svg/g)).toHaveLength(2);
  expect(html).toContain(`aria-label="${nl.profile.language}"`);
});
