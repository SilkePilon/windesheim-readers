// Reads the Kennismeting part of DPD's results table from the decoded DOM.
// Strict on purpose: anything unexpected is DpdError("changed"), so a
// half-understood table is never stored as real scores. A table with the
// expected header but no Kennismeting rows at all is DpdError("empty").
import { ACTIVITIES, ACTIVITY_NAME, type DpdKm } from "../../../shared/km";
import { byTag, cleanText, type DomNode } from "./dom";
import { DpdError } from "./http";

type Cells = DpdKm["totals"];

const KM_ROW = /^([►▼])?\s*Kennismeting (\d+)$/;
const SUBJECT_ROW = /^↳\s*(\S.*)$/;
const CELL = /^(\d+) \((\d+)\)$/;

const changed = (detail: string) => new DpdError("changed", detail);

/** Element children, looking through the tag-less container nodes (components, markup) in between. */
export function elementChildren(n: DomNode): DomNode[] {
  const out: DomNode[] = [];
  for (const c of n.children) {
    if (c.tag) out.push(c);
    else if (c.text === undefined) out.push(...elementChildren(c));
  }
  return out;
}

const cellsOf = (tr: DomNode, tag: "td" | "th") => elementChildren(tr).filter((c) => c.tag === tag);

/** A table row's Kennismeting number and whether it is collapsed (►), or null for other rows. */
export function kmRow(tr: DomNode): { km: number; collapsed: boolean } | null {
  const first = cellsOf(tr, "td")[0];
  const m = first ? KM_ROW.exec(cleanText(first)) : null;
  return m ? { km: Number(m[2]), collapsed: m[1] === "►" } : null;
}

/** The subject name of a "↳ subject" row, or null. */
function subjectOf(tr: DomNode): string | null {
  const first = cellsOf(tr, "td")[0];
  const m = first ? SUBJECT_ROW.exec(cleanText(first)) : null;
  return m ? m[1]!.trim() : null;
}

function rowsOf(section: DomNode): DomNode[] {
  return elementChildren(section).filter((c) => c.tag === "tr");
}

function checkHeader(table: DomNode): void {
  const thead = elementChildren(table).find((c) => c.tag === "thead");
  const tr = thead && rowsOf(thead)[0];
  if (!tr) throw changed("results table has no header");
  const names = cellsOf(tr, "th").map(cleanText);
  const want = ACTIVITIES.map((a) => ACTIVITY_NAME[a]);
  if (names.length !== want.length + 1 || want.some((w, i) => names[i + 1] !== w)) throw changed("activity columns differ");
}

/** DPD fills the cells of a Kennismeting the student didn't take with light grey. */
const GREY = /background-color:\s*light-?gr[ae]y\b/i;
const isGrey = (td: DomNode) => GREY.test(td.attrs.style ?? "");

function readCells(tds: DomNode[]): Cells {
  if (tds.length !== ACTIVITIES.length + 1) throw changed("row has the wrong number of cells");
  const out = {} as Cells;
  ACTIVITIES.forEach((a, i) => {
    const text = cleanText(tds[i + 1]!);
    if (text === "--") {
      out[a] = null;
      return;
    }
    const m = CELL.exec(text);
    // The cell text is a score: keep it out of the message.
    if (!m) throw changed("a cell is not 'x (y)' or '--'");
    out[a] = { correct: Number(m[1]), total: Number(m[2]) };
  });
  return out;
}

/** Kennismeting rows and their "↳ subject" rows, in DPD's order. Stops at the datapunt rows. */
export function parseKmTable(dom: DomNode): DpdKm[] {
  const tables = byTag(dom, "table");
  const table = tables.find((t) => byTag(t, "tr").some((tr) => kmRow(tr))) ?? tables[0];
  if (!table) throw changed("no results table");
  checkHeader(table);
  const tbody = elementChildren(table).find((c) => c.tag === "tbody");
  if (!tbody) throw changed("results table has no body");

  const rows = rowsOf(tbody);
  // Early in a semester DPD lists no Kennismeting yet: nothing to store, and DPD hasn't changed.
  if (!rows.some((r) => kmRow(r) || subjectOf(r))) throw new DpdError("empty", "no Kennismeting rows yet");

  const kms: DpdKm[] = [];
  let current: DpdKm | undefined;
  for (const [i, tr] of rows.entries()) {
    const tds = cellsOf(tr, "td");
    const km = kmRow(tr);
    if (km) {
      // A collapsed row hides its subjects; parsing it would store partial data.
      if (km.collapsed) throw changed("a Kennismeting row is still collapsed");
      current = { km: km.km, missed: tds.slice(1).every(isGrey), totals: readCells(tds), subjects: [] };
      kms.push(current);
      continue;
    }
    const subject = subjectOf(tr);
    if (subject) {
      if (!current) throw changed("subject row before any Kennismeting row");
      current.subjects.push({ subject, cells: readCells(tds) });
      continue;
    }
    if (current) {
      // The datapunt rows ("Persoonlijk leiderschap - DP0.1 …") follow. Kennismeting or
      // subject rows further down would mean the table is split, and we'd store part of it.
      if (rows.slice(i + 1).some((r) => kmRow(r) || subjectOf(r))) throw changed("Kennismeting rows after other rows");
      break;
    }
    throw changed("unexpected row before the Kennismeting rows");
  }
  return kms;
}
