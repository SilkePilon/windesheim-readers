import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import nl from "../src/locales/nl";
import { KmTable } from "../src/components/km/km-table";
import type { KmCell, KmReader } from "../shared/km";

const i18n = i18next.createInstance();
await i18n.use(initReactI18next).init({
  resources: { nl: { translation: nl } },
  lng: "nl",
  interpolation: { escapeValue: false },
  returnObjects: true,
});

const readers: KmReader[] = [
  { readerId: "r1", title: "Infra reader", subject: "Infrastructuur", code: "IN", questions: 40, current: true },
  { readerId: "r2", title: "Software reader", subject: "Software", code: "SO", questions: 20, current: false },
];
const cells: KmCell[] = [
  { readerId: "r1", activity: "analyseren", total: 9, answered: 5, correct: 3 },
  { readerId: "r1", activity: "adviseren", total: 14, answered: 0, correct: 0 },
  // Untagged: not a column, but counted in Totaal.
  { readerId: "r1", activity: null, total: 4, answered: 2, correct: 2 },
  { readerId: "r2", activity: "realiseren", total: 6, answered: 2, correct: 2 },
];

function render(onCell?: (readerId: string, activity: string) => void) {
  return renderToString(
    <I18nextProvider i18n={i18n}>
      <KmTable readers={readers} cells={cells} onCell={onCell} />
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
const unescape = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
/** The text inside the element that starts at `tag` (up to its matching close tag, no nesting of the same name). */
const textOf = (html: string, tag: { name: string; end: number }) =>
  html.slice(tag.end, html.indexOf(`</${tag.name}>`, tag.end)).replace(/<[^>]+>/g, "").replace(/<!-- -->/g, "");

const tappable = render(() => {});
const tags = scanTags(tappable);
const tds = tags.filter((t) => t.name === "td");
const cellTd = (readerId: string, activity: string) => tds.find((t) => t.attrs["data-reader"] === readerId && t.attrs["data-activity"] === activity)!;

describe("KmTable", () => {
  test("a practised cell shows correct and (answered) in its band colour", () => {
    const td = cellTd("r1", "analyseren");
    expect(td.attrs.style).toContain("background:rgb(69,148,211)");
    const text = textOf(tappable, td);
    expect(text).toContain("3");
    expect(text).toContain("(5)");
  });

  test("an unpractised cell shows the number of questions", () => {
    expect(textOf(tappable, cellTd("r1", "adviseren"))).toContain("14 vr.");
  });

  test("an empty cell shows a dash and is not a button", () => {
    const td = cellTd("r1", "ontwerpen");
    const next = tags.find((t) => t.index > td.index && (t.name === "td" || t.name === "button"))!;
    expect(next.name).toBe("td");
    expect(textOf(tappable, td)).toBe("–");
  });

  test("Totaal sums the row including untagged questions", () => {
    const tot = cellTd("r1", "total");
    // 3+0+2 correct of 5+0+2 answered → 5 (7), 5/7 = 0.71 → the light-green band.
    const text = textOf(tappable, tot);
    expect(text).toContain("5");
    expect(text).toContain("(7)");
    expect(tot.attrs.style).toContain("background:rgb(141,204,107)");
  });

  test("tappable cells are labelled buttons; Totaal is not", () => {
    const buttons = tags.filter((t) => t.name === "button").map((b) => unescape(b.attrs["aria-label"]));
    expect(buttons).toContain("Infrastructuur, Analyseren: 3 goed van 5 gemaakt; 9 vragen");
    expect(buttons).toContain("Software, Realiseren: 2 goed van 2 gemaakt; 6 vragen");
    // 3 cells with questions; empty cells and the Totaal column are not buttons.
    expect(buttons).toHaveLength(3);
  });

  test("without onCell nothing is a button", () => {
    expect(render()).not.toContain("<button");
  });

  test("headers are scoped th elements", () => {
    const ths = tags.filter((t) => t.name === "th");
    expect(ths.filter((t) => t.attrs.scope === "col")).toHaveLength(7);
    expect(ths.filter((t) => t.attrs.scope === "row")).toHaveLength(2);
  });
});
