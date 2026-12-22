/*
  The Elite Style's turn: one swing for every panel (owner: separate panels "fan out", "it should keep the same
  angle/swing to all of them"). Under perspective(d) rotateY(t) a panel's top and bottom edges close in toward its middle,
  and the shallower the depth the harder. With the depth from each panel's own height a short panel closed in hard, so a
  stack splayed like blinds. Every panel has the screen's height as its depth: the same turn, and edges that close in only
  a few pixels, so neighbours stay near parallel. Each still turns about its own middle: a shared vanishing point at the
  screen's middle moved a panel near the top of the screen ~60 px toward it and out of its own window, which cut it off.
*/
const TILT_DEPTH_MIN_PX = 240;

export function sharedTiltDepthPx(screenHeight: number): number {
  return Math.round(Math.max(TILT_DEPTH_MIN_PX, Number.isFinite(screenHeight) ? screenHeight : 0));
}
