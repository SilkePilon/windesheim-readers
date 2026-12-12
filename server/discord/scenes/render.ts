// Turns a scene's element tree into an attachable picture with its alt text.
import type { ReactNode } from "react";
import { renderPng } from "../../og/render";
import { fairCap } from "./theme";
import type { Scene } from "./types";

/** Discord's limit for a media-gallery item description. */
const ALT_MAX = 1024;
/** A list item in an alt text keeps at least this many characters, so it is still named. */
const ITEM_MIN = 32;
/** A sentence before the list is never cut shorter than this. */
const HEAD_MIN = 60;

type Part = string | null | undefined | false;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** `s` cut to at most `n` characters; an ellipsis marks the cut (never half an emoji). */
function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  let end = Math.max(0, n - 1);
  if (end > 0 && /[\uD800-\uDBFF]/.test(s[end - 1]!)) end--;
  return `${s.slice(0, end).trimEnd()}…`;
}

/** Render a scene in-process (warm: ~45 ms for a 1200×660 scene, ~100 ms for the tallest). */
export async function renderScene(node: ReactNode, size: { width: number; height: number }, alt: string, name = "scene.png"): Promise<Scene> {
  return { png: await renderPng(node, size), name, alt: clip(oneLine(alt), ALT_MAX) };
}

/** Alt-text parts as sentences: empty parts are dropped and each ends in punctuation. */
export const sentences = (...parts: Part[]) =>
  parts
    .map((p) => oneLine(p || ""))
    .filter(Boolean)
    .map((p) => (/[.!?:…]$/.test(p) ? p : `${p}.`))
    .join(" ");

/**
 * Alt text that ends in a list (the answer options, who picked what): the `head` sentences,
 * then "label: item; item; …", within 1024 characters. The items share what the head leaves:
 * short ones stay whole and long ones are cut to one length (at least ITEM_MIN) with an
 * ellipsis, so every item is named. A head that leaves too little gives up its longest part first.
 */
export function altWithList(head: Part[], label: string, items: string[]): string {
  const parts = head.map((p) => oneLine(p || "")).filter(Boolean);
  const list = items.map(oneLine).filter(Boolean);
  if (!list.length) return sentences(...parts);
  const lead = `${oneLine(label)}: `;
  const seps = 2 * (list.length - 1);
  // What the list needs at least, with the space before it and its full stop.
  const least = 2 + lead.length + seps + list.reduce((a, s) => a + Math.min(s.length, ITEM_MIN), 0);
  const over = () => sentences(...parts).length + least - ALT_MAX;
  while (over() > 0) {
    const i = parts.reduce((m, p, j) => (p.length > parts[m]!.length ? j : m), 0);
    if (parts[i]!.length <= HEAD_MIN) break;
    parts[i] = clip(parts[i]!, Math.max(HEAD_MIN, parts[i]!.length - over()));
  }
  const room = ALT_MAX - sentences(...parts).length - 2 - lead.length - seps;
  const cap = Math.max(ITEM_MIN, fairCap(list.map((s) => s.length), room));
  return sentences(...parts, lead + list.map((s) => clip(s, cap)).join("; "));
}
