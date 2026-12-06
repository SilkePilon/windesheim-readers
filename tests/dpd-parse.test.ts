import { describe, expect, test } from "bun:test";
import { decodeHubMessage } from "../server/lib/dpd/msgpack-hub";
import { decodeRenderBatch } from "../server/lib/dpd/render-batch";
import { BlazorDom, byTag, cleanText, find, node, walk, type DomNode } from "../server/lib/dpd/dom";
import { DpdError, parseKmTable } from "../server/lib/dpd/index";
import session from "./fixtures/dpd/session.json";

/** Replays the recorded render batches into a fresh DOM. */
function sessionDom(): DomNode {
  const dom = new BlazorDom();
  for (const f of session.frames) {
    if (f.kind !== "binary" || f.dir !== "in") continue;
    const m = decodeHubMessage(new Uint8Array(Buffer.from(f.base64, "base64")));
    if (m.type !== 1) continue;
    if (m.target === "JS.AttachComponent") dom.attachRootComponent(m.args[0] as number);
    if (m.target === "JS.RenderBatch") dom.applyBatch(decodeRenderBatch(m.args[1] as Uint8Array));
  }
  return dom.root;
}

function kind(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof DpdError ? e.kind : `not a DpdError: ${String(e)}`;
  }
  return undefined;
}

/** Sets the text of the first text node whose text (trimmed) equals `from`. */
function setText(root: DomNode, from: string, to: string, pred: (n: DomNode) => boolean = () => true): void {
  const n = [...walk(root)].find((x) => x.text?.trim() === from && pred(x));
  if (!n) throw new Error(`text ${from} not found`);
  n.text = to;
}

const insideTbody = (n: DomNode) => {
  for (let p = n.parent; p; p = p.parent) if (p.tag === "tbody") return true;
  return false;
};

describe("parseKmTable", () => {
  test("parses the recorded session: 4 Kennismetingen with their subjects", () => {
    const kms = parseKmTable(sessionDom());
    expect(kms.map((k) => k.km)).toEqual([1, 2, 3, 4]);
    expect(kms.map((k) => k.subjects.length)).toEqual([5, 1, 2, 3]);
    // DPD greys out Kennismeting 3 (not taken): its total cells are lightgrey.
    expect(kms.map((k) => k.missed)).toEqual([false, false, true, false]);

    const km4 = kms[3]!;
    expect(km4.subjects.map((s) => s.subject)).toEqual(["Gebruikersinteractie", "Software", "Organisatieprocessen"]);
    expect(km4.subjects[0]!.cells.analyseren).toEqual({ correct: 6, total: 9 });
    expect(km4.totals).toEqual({
      analyseren: { correct: 17, total: 22 },
      adviseren: { correct: 5, total: 7 },
      ontwerpen: { correct: 12, total: 20 },
      realiseren: { correct: 11, total: 18 },
      manage_control: { correct: 9, total: 13 },
    });
  });

  test("keeps subjects outside the Kennismeting and maps -- to null", () => {
    const km1 = parseKmTable(sessionDom())[0]!;
    expect(km1.subjects.map((s) => s.subject)).toEqual([
      "Infrastructuur",
      "Gebruikersinteractie",
      "Software",
      "Organisatieprocessen",
      "Hardware Interfacing",
    ]);
    const op = km1.subjects[3]!.cells;
    expect(op.analyseren).toEqual({ correct: 6, total: 7 });
    expect(op.manage_control).toBeNull();
  });

  test("stops at the datapunt rows after the Kennismeting rows", () => {
    const all = parseKmTable(sessionDom()).flatMap((k) => k.subjects.map((s) => s.subject));
    expect(all.some((s) => s.includes("DP"))).toBe(false);
    expect(all.length).toBe(11);
  });

  test("a renamed activity header is a change", () => {
    const root = sessionDom();
    const th = byTag(byTag(root, "thead")[0]!, "th").find((x) => cleanText(x) === "Analyseren")!;
    setText(th, "Analyseren", "Analyse");
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });

  test("a missing or extra activity column is a change", () => {
    const root = sessionDom();
    const tr = byTag(byTag(root, "thead")[0]!, "tr")[0]!;
    tr.children.pop();
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });

  test("a cell that is not 'x (y)' or '--' is a change", () => {
    const root = sessionDom();
    setText(root, "6 (9)", "6 of 9", insideTbody);
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });

  test("renamed Kennismeting rows (their subject rows still there) are a change", () => {
    const root = sessionDom();
    for (const n of walk(root)) if (n.text?.startsWith("Kennismeting")) n.text = "Toets";
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });

  test("a valid header with no Kennismeting rows yet is empty, not a change", () => {
    const root = sessionDom();
    const tbody = byTag(root, "tbody").find((b) => byTag(b, "tr").some((tr) => cleanText(tr).includes("Kennismeting")))!;
    const drop = (n: DomNode) => {
      n.children = n.children.filter((c) => !(c.tag === "tr" && /Kennismeting \d|↳/.test(cleanText(c))));
      for (const c of n.children) if (c.tag !== "tr") drop(c);
    };
    drop(tbody);
    expect(byTag(tbody, "tr").length).toBeGreaterThan(0); // the datapunt rows stay
    expect(kind(() => parseKmTable(root))).toBe("empty");
  });

  test("a valid header with an empty body is empty", () => {
    const root = sessionDom();
    for (const tbody of byTag(root, "tbody")) tbody.children = [];
    expect(kind(() => parseKmTable(root))).toBe("empty");
  });

  test("a renamed header with no Kennismeting rows is still a change", () => {
    const root = sessionDom();
    for (const tbody of byTag(root, "tbody")) tbody.children = [];
    const th = byTag(byTag(root, "thead")[0]!, "th").find((x) => cleanText(x) === "Analyseren")!;
    setText(th, "Analyseren", "Analyse");
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });

  test("no results table is a change", () => {
    const root = sessionDom();
    const table = find(root, (n) => n.tag === "table")!;
    table.parent!.children.splice(table.parent!.children.indexOf(table), 1);
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });

  test("Kennismeting rows after an interruption are a change, not silently dropped", () => {
    const root = sessionDom();
    const km4 = byTag(root, "tr").find((tr) => cleanText(tr).includes("Kennismeting 4"))!;
    const other = node({ tag: "tr" });
    const td = node({ tag: "td", parent: other });
    td.children.push(node({ text: "Persoonlijk leiderschap - DP0.1", parent: td }));
    other.children.push(td);
    const siblings = km4.parent!.children;
    siblings.splice(siblings.indexOf(km4), 0, other);
    other.parent = km4.parent;
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });

  test("a still collapsed Kennismeting row is a change (its subjects would be missing)", () => {
    const root = sessionDom();
    setText(root, "▼", "►");
    expect(kind(() => parseKmTable(root))).toBe("changed");
  });
});
