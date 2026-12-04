/**
 * The Bubble, as the star and system predictions leave it out (owner 2026-12-04, plan-1.4.5.md §4a4: "Exclude the
 * bubble from here, too much developer variables + they can change things there. Even Procgen systems in the bubble
 * should be excluded for system/star predictions, they should only be allowed for exobio").
 *
 * A sphere round Sol: of the 20,640 systems Frontier populated, 20,539 are nearer Sol than Colonia, 99.0 % of those
 * within 298 ly, 99.7 % within 400 and 20,456 within 500 (docs/perf/1.4.5/bubble_extent.ts); past that only lone
 * outposts, which leave the list on their own (server/developerPopulatedSystems.ts `developerNumbersIn`). A boxel
 * any part of which is in the sphere is out: any of its systems may be.
 */

export const BUBBLE_RADIUS_LY = 500;

/** Tests only: the rules measured near Sol before the Bubble was left out (the replaced stars) stay testable. */
let ruleOn = true;
export function setBubbleRuleForTests(on: boolean): void {
  ruleOn = on;
}

/** Does the cube with its low corner at `origin` and side `cubeLy` reach into the Bubble? */
export function cubeTouchesBubble(origin: readonly [number, number, number], cubeLy: number): boolean {
  if (!ruleOn) return false;
  let d2 = 0;
  for (let i = 0; i < 3; i++) {
    const lo = origin[i]!;
    const hi = lo + cubeLy;
    const c = lo > 0 ? lo : hi < 0 ? hi : 0;
    d2 += c * c;
  }
  return d2 <= BUBBLE_RADIUS_LY * BUBBLE_RADIUS_LY;
}

/** The same for a boxel given by its centre (the expedition planner's boxels). */
export function boxelTouchesBubble(b: { center: { x: number; y: number; z: number }; cubeLy: number }): boolean {
  const h = b.cubeLy / 2;
  return cubeTouchesBubble([b.center.x - h, b.center.y - h, b.center.z - h], b.cubeLy);
}
