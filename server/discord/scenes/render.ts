// Turns a scene's element tree into an attachable picture with its alt text.
import type { ReactNode } from "react";
import { renderPng } from "../../og/render";
import type { Scene } from "./types";

/** Discord's limit for a media-gallery item description. */
const ALT_MAX = 1024;

/** Alt text on one line, at most 1024 characters; an ellipsis marks a cut. */
function clipAlt(alt: string): string {
  const s = alt.replace(/\s+/g, " ").trim();
  if (s.length <= ALT_MAX) return s;
  let end = ALT_MAX - 1;
  // Never split an emoji (a surrogate pair) in half.
  if (/[\uD800-\uDBFF]/.test(s[end - 1]!)) end--;
  return `${s.slice(0, end)}…`;
}

/** Render a scene in-process (warm: ~45 ms for a 1200×660 scene, ~100 ms for the tallest). */
export async function renderScene(node: ReactNode, size: { width: number; height: number }, alt: string, name = "scene.png"): Promise<Scene> {
  return { png: await renderPng(node, size), name, alt: clipAlt(alt) };
}

/** Alt-text parts as sentences: empty parts are dropped and each ends in punctuation. */
export const sentences = (...parts: (string | null | undefined | false)[]) =>
  parts
    .map((p) => (p || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((p) => (/[.!?:…]$/.test(p) ? p : `${p}.`))
    .join(" ");
