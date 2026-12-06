import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { shortLabels, SubjectPicker, type PickerSubject } from "../src/components/km/subject-picker";

const SUBJECTS: PickerSubject[] = [
  { id: "a", name: "Infrastructuur", code: "IN" },
  { id: "b", name: "Software", code: "SO" },
  { id: "c", name: "Informatiemanagement", code: "IN" },
];

describe("SubjectPicker", () => {
  test("phone labels are the codes; clashing codes fall back to the start of the name", () => {
    expect(shortLabels(SUBJECTS)).toEqual(new Map([["a", "Infr"], ["b", "SO"], ["c", "Info"]]));
  });

  test("chips wrap (never a clipped scroller); every chip is named in full; the picked one is pressed", () => {
    const html = renderToString(<SubjectPicker label="Vak" allLabel="Alle vakken" subjects={SUBJECTS} value="b" onChange={() => {}} />);
    expect(html).toContain('role="group" aria-label="Vak" class="flex flex-wrap gap-2"');
    expect(html).not.toContain("overflow-x-auto");
    expect(html).toContain('aria-pressed="false"');
    expect(html).toMatch(/aria-pressed="true" aria-label="Software"/);
    for (const s of SUBJECTS) expect(html).toContain(`aria-label="${s.name}"`);
    expect(html).toContain(">Alle vakken<");
  });

  test("without allLabel there is no all chip", () => {
    const html = renderToString(<SubjectPicker label="Vak" subjects={SUBJECTS} value="a" onChange={() => {}} />);
    expect(html.match(/<button/g)).toHaveLength(3);
  });
});
