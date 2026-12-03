/**
 * System map layout, rebuilt to read like the game's own map (owner, 2026-09-27, with a screenshot of
 * Tegnae IJ-A b58-0 as the reference). Replaces the rule-by-rule `systemMapGeometry.ts`.
 *
 * What the game draws, and so what this lays out:
 * - **Stars in one column**, top to bottom in designation order. Pairs and their nesting are joined
 *   by brackets on the column's **left**: each member has a short tick to a vertical rail, and the
 *   rail's own tick goes one step further left to the parent's rail.
 * - A **barycentre that has planets** shows as an × in the column, between its members (the game's
 *   A, B, ×ABC, C, D); its planets run right from the ×.
 * - **Planets** run right from their star on one line, in designation order.
 *   Planet pairs get the same bracket turned sideways: ticks **up** to a rail above the pair.
 * - **Moons** hang under their planet in a column; moon pairs get the column bracket on the left.
 *
 * Everything is measured before it is placed: a planet's slot holds its label, its moons, their
 * brackets and marks; a row holds its slots; the column stacks rows. Nothing is positioned by a
 * special case, so nothing can overlap — the constants below are gaps, not fixes.
 *
 * Pure: tree in, geometry out. The drawing (`SystemMapDrawing.tsx`) decides how things look.
 */

export { MARK_PAD, NAME_FONT, R_BARY, starClassOf, starRadius, textWidth } from "./systemMapModel.js";
export type { MapBelt, MapItem, MapItemKind, MapLayout, MapLine, StarClassKey } from "./systemMapModel.js";
export { computeSystemMapLayout, neighbourInDirection, orbitChain } from "./systemMapCompute.js";
