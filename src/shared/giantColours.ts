/**
 * The seven cloud colours the game paints a gas giant in, as edexo_hud.dll's gas giant scanner reads them
 * (server/giantPicture.ts), lowest layer first: layer 1 is the ladder's rung 1 (gggLadder.ts).
 */
export type CloudColour = readonly [r: number, g: number, b: number];

/** Green over the larger of red and blue: the default green peaks near 200, any other cloud colour stays under 5. */
const GREEN_OVER = 100;

/** The green the game leaves a layer in whose colour it did not find: a green gas giant's. */
export function isDefaultGreen([r, g, b]: CloudColour): boolean {
  return g - Math.max(r, b) > GREEN_OVER;
}

/** Class I from this temperature on is painted with one and the same picture (of 590 seen, all 552 below it had their own and none of the 38 above). */
const ONE_PICTURE_FROM_K = 140;

/** Whether the game has colours of its own for this gas giant. */
export function hasOwnColours(planetClass: string | null | undefined, tempK: number | null | undefined): boolean {
  return !(planetClass === "Sudarsky class I gas giant" && tempK != null && tempK >= ONE_PICTURE_FROM_K);
}

/** "#c17400"; what passes 0 or 255 is held to it. */
export function colourHex(c: CloudColour): string {
  return `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
}
