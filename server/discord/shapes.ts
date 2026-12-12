// The answer shapes, in the site's order (src/pages/battle/stage.tsx): triangle/pink,
// diamond/blue, circle/gold, square/mint, then hexagon/orange and star/lilac for the rare
// fifth and sixth option. Pictures, button icons and text icons all key on these names.

export type ShapeName = "triangle" | "diamond" | "circle" | "square" | "hexagon" | "star";

export const SHAPE_ORDER: readonly ShapeName[] = ["triangle", "diamond", "circle", "square", "hexagon", "star"];

/**
 * The options a question shows: one per shape. A question with more than six shows its first six,
 * or, when its right answer (`right`, an index into `options`) is further down, its first five and
 * the right one, so the right answer can always be picked. `index[i]` is the index in `options` of
 * the option shown in place `i`.
 */
export function capOptions<T>(options: readonly T[], right?: number): { options: T[]; index: number[] } {
  const max = SHAPE_ORDER.length;
  const all = options.map((_, i) => i);
  const index =
    options.length <= max ? all : right !== undefined && Number.isInteger(right) && right >= max && right < options.length ? [...all.slice(0, max - 1), right] : all.slice(0, max);
  return { options: index.map((i) => options[i]!), index };
}

/** The shape of option `i` (an index into `options`) of a multiple-choice question: that of the place it shows in, or null when it isn't shown. */
export function shapeOf(options: readonly unknown[], right: number, i: number): ShapeName | null {
  const place = capOptions(options, right).index.indexOf(i);
  return place < 0 ? null : (SHAPE_ORDER[place] ?? null);
}

/**
 * Shapes for a question's options, in display order. True/false shows [Waar, Niet waar]:
 * Waar is the blue diamond and Niet waar the pink triangle, like the site.
 */
export function shapesFor(kind: "mc" | "tf", count: number): ShapeName[] {
  if (kind === "tf") return ["diamond", "triangle"];
  return SHAPE_ORDER.slice(0, Math.max(0, Math.min(count, SHAPE_ORDER.length)));
}
