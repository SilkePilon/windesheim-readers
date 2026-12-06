import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { FeedbackSheet } from "../src/components/game/feedback-sheet";

describe("FeedbackSheet", () => {
  test("is a full-width bottom sheet on mobile and a floating centred card from md", () => {
    const html = renderToString(<FeedbackSheet tone="success" title="Goed" nextLabel="Volgende" onNext={() => {}} />);
    const cls = html.match(/<div[^>]*data-slot="feedback-sheet"[^>]*class="([^"]*)"/)?.[1] ?? html.match(/<div[^>]*class="([^"]*)"[^>]*data-slot="feedback-sheet"/)?.[1] ?? "";
    expect(cls).toContain("inset-x-0");
    expect(cls).toContain("bottom-0");
    for (const c of ["md:inset-x-auto", "md:bottom-4", "md:max-w-2xl", "md:rounded-[26px]"]) expect(cls).toContain(c);
  });
});
