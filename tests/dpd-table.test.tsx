import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import nl from "../src/locales/nl";
import { DpdTable, toggleKm } from "../src/components/km/dpd-table";
import type { DpdKm } from "../shared/km";
import fixture from "./fixtures/dpd/kms.json";

const i18n = i18next.createInstance();
await i18n.use(initReactI18next).init({
  resources: { nl: { translation: nl } },
  lng: "nl",
  interpolation: { escapeValue: false },
  returnObjects: true,
});

const kms = fixture as DpdKm[];

function render(list: DpdKm[], defaultOpen?: number[]) {
  return renderToString(
    <I18nextProvider i18n={i18n}>
      <DpdTable kms={list} defaultOpen={defaultOpen} />
    </I18nextProvider>,
  );
}

/** Minimal tag scanner: bun test has no DOM. Returns every opening tag with its attributes and position. */
function scanTags(src: string) {
  const tags: { name: string; attrs: Record<string, string>; index: number; end: number }[] = [];
  const re = /<([a-zA-Z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>/g;
  for (let m; (m = re.exec(src)); ) {
    const attrs: Record<string, string> = {};
    for (const a of m[2].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] ?? "";
    tags.push({ name: m[1].toLowerCase(), attrs, index: m.index, end: re.lastIndex });
  }
  return tags;
}
const textOf = (html: string, tag: { name: string; end: number }) =>
  html.slice(tag.end, html.indexOf(`</${tag.name}>`, tag.end)).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "");

const html = render(kms, [4]);
const tags = scanTags(html);
const cell = (src: { html: string; tags: ReturnType<typeof scanTags> }, row: string, activity: string) =>
  src.tags.find((t) => t.name === "td" && t.attrs["data-row"] === row && t.attrs["data-activity"] === activity)!;
const page = { html, tags };

describe("DpdTable", () => {
  test("a subject cell shows correct (total) as a light tint of its band", () => {
    // Kennismeting 4, Gebruikersinteractie, Analyseren: 6 of 9 = 0.667 → light green, as a tint with a solid edge.
    const td = cell(page, "4|Gebruikersinteractie", "analyseren");
    expect(td.attrs.style).toContain("background:color-mix(in oklab, rgb(141,204,107) 28%, transparent)");
    expect(td.attrs.style).toContain("box-shadow:inset 0 0 0 2px rgb(141,204,107)");
    expect(td.attrs.style).not.toContain("color:#0e1c28");
    const text = textOf(html, td);
    expect(text).toContain("6");
    expect(text).toContain("(9)");
  });

  test("totals rows are coloured by band too", () => {
    // Kennismeting 4 Analyseren: 17 of 22 = 0.77 → green.
    const td = cell(page, "4", "analyseren");
    expect(td.attrs.style).toContain("background:rgb(105,194,115)");
    expect(textOf(html, td)).toContain("17");
    expect(textOf(html, td)).toContain("(22)");
  });

  test("a Kennismeting DPD greyed out is grey and labelled niet gemaakt", () => {
    // Kennismeting 3 wasn't taken: every total cell is grey, no band colour, whatever its numbers.
    for (const a of ["analyseren", "adviseren", "ontwerpen", "realiseren", "manage_control"]) {
      const td = cell(page, "3", a);
      expect(td.attrs.style).toBeUndefined();
      expect(td.attrs["data-missed"]).toBe("true");
      expect(td.attrs.class).toContain("bg-track");
      expect(td.attrs.title).toContain("niet gemaakt");
    }
    // Opened, its subject rows are grey outlines.
    const open = render(kms.filter((k) => k.km === 3), [3]);
    const sub = cell({ html: open, tags: scanTags(open) }, "3|Software", "analyseren");
    expect(sub.attrs.style).toBeUndefined();
    expect(sub.attrs.class).toContain("bg-transparent");
  });

  test("every Kennismeting starts closed, without subject rows", () => {
    const out = render(kms);
    const outTags = scanTags(out);
    const toggles = outTags.filter((t) => t.name === "button" && "aria-expanded" in t.attrs);
    expect(toggles).toHaveLength(4);
    expect(toggles.every((b) => b.attrs["aria-expanded"] === "false")).toBe(true);
    expect(outTags.filter((t) => t.name === "tr" && t.attrs["data-row"]?.includes("|"))).toEqual([]);
  });

  test("a null cell shows a dash", () => {
    // Kennismeting 1 has Organisatieprocessen without Manage & Control; renumbered and opened.
    const km1 = { ...kms[0]!, km: 5 };
    const one = render([...kms, km1], [5]);
    const td = cell({ html: one, tags: scanTags(one) }, "5|Organisatieprocessen", "manage_control");
    expect(textOf(one, td)).toBe("–");
    expect(td.attrs.style).toBeUndefined();
  });

  test("rows are labelled Kennismeting n with a toggle; only the opened one shows subjects", () => {
    const toggles = tags.filter((t) => t.name === "button" && "aria-expanded" in t.attrs);
    // The full label (shown from sm, read by screen readers), after the phone label (the number, aria-hidden).
    expect(toggles.map((b) => textOf(html, b))).toEqual(["1Kennismeting 1", "2Kennismeting 2", "3Kennismeting 3niet gemaakt", "4Kennismeting 4"]);
    expect(html).toContain('<span aria-hidden="true" class="sm:hidden">4</span><span class="max-sm:sr-only">Kennismeting 4</span>');
    expect(toggles.map((b) => b.attrs["aria-expanded"])).toEqual(["false", "false", "false", "true"]);
    // Subject rows only for Kennismeting 4.
    const rows = tags.filter((t) => t.name === "tr" && t.attrs["data-row"]?.includes("|")).map((t) => t.attrs["data-row"]);
    expect(rows).toEqual(["4|Gebruikersinteractie", "4|Software", "4|Organisatieprocessen"]);
    expect(html).toContain("↳ Gebruikersinteractie");
    expect(html).not.toContain("KM");
  });

  test("headers are scoped th elements", () => {
    const ths = tags.filter((t) => t.name === "th");
    expect(ths.filter((t) => t.attrs.scope === "col")).toHaveLength(6);
    // 4 Kennismeting rows + 3 subject rows.
    expect(ths.filter((t) => t.attrs.scope === "row")).toHaveLength(7);
  });

  test("a tap opens a closed row and closes an open one, leaving the others", () => {
    const open = new Set([4]);
    expect([...toggleKm(open, 2)].sort()).toEqual([2, 4]);
    expect([...toggleKm(open, 4)]).toEqual([]);
    expect([...open]).toEqual([4]);
  });
});
