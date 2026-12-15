import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import nl from "../src/locales/nl";
import en from "../src/locales/en";
import { PrivacyEn, PrivacyNl } from "../src/pages/legal/privacy-content";
import { TermsEn, TermsNl } from "../src/pages/legal/terms-content";
import { LEGAL } from "../shared/legal";
import { readFileSync } from "node:fs";

async function render(lng: "nl" | "en", Doc: () => React.JSX.Element) {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({
    resources: { nl: { translation: nl }, en: { translation: en } },
    lng,
    interpolation: { escapeValue: false },
  });
  return renderToString(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <Doc />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const DOCS = [
  ["nl", "privacy", PrivacyNl],
  ["en", "privacy", PrivacyEn],
  ["nl", "terms", TermsNl],
  ["en", "terms", TermsEn],
] as const;

describe("legal pages", () => {
  for (const [lng, name, Doc] of DOCS) {
    test(`${name} (${lng}): contact, date, no unresolved keys`, async () => {
      const html = await render(lng, Doc);
      expect(html).toContain(`mailto:${LEGAL.contactEmail}`);
      expect(html).toContain(lng === "nl" ? "Laatst bijgewerkt op 15 december 2026" : "Last updated on 15 December 2026");
      expect(html).not.toMatch(/\blegal\.[a-z]+/i);
      // Never presented as an official Windesheim service.
      expect(html).toContain(lng === "nl" ? "geen officiële dienst van Windesheim" : "not an official Windesheim service");
    });
  }

  test("the privacy policy names every outside party the code sends personal data to", async () => {
    for (const Doc of [PrivacyNl, PrivacyEn]) {
      const html = await render("nl", Doc);
      for (const party of ["Cloudflare", "Resend", "Google", "Anthropic", "OpenAI", "OpenRouter", "Discord", "DPD", "GitHub"]) expect(html).toContain(party);
      expect(html).toContain("12");
    }
  });

  test("the terms point at the AGPL, and the repo ships it", async () => {
    for (const [lng, Doc] of [["nl", TermsNl], ["en", TermsEn]] as const) expect(await render(lng, Doc)).toContain("agpl-3.0");
    expect(readFileSync("LICENSE", "utf8")).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(JSON.parse(readFileSync("package.json", "utf8")).license).toBe("AGPL-3.0-only");
  });
});
