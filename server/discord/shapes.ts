// The answer shapes, in the site's order (src/pages/battle/stage.tsx): triangle/pink,
// diamond/blue, circle/gold, square/mint, then hexagon/orange and star/lilac for the rare
// fifth and sixth option. Pictures, button icons and text icons all key on these names.

export type ShapeName = "triangle" | "diamond" | "circle" | "square" | "hexagon" | "star";

export const SHAPE_ORDER: readonly ShapeName[] = ["triangle", "diamond", "circle", "square", "hexagon", "star"];

/** The options a question shows: one per shape, so a question with more than six shows its first six. */
export const capOptions = <T>(options: readonly T[]): T[] => options.slice(0, SHAPE_ORDER.length);

/**
 * Shapes for a question's options, in display order. True/false shows [Waar, Niet waar]:
 * Waar is the blue diamond and Niet waar the pink triangle, like the site.
 */
export function shapesFor(kind: "mc" | "tf", count: number): ShapeName[] {
  if (kind === "tf") return ["diamond", "triangle"];
  return SHAPE_ORDER.slice(0, Math.max(0, Math.min(count, SHAPE_ORDER.length)));
}
