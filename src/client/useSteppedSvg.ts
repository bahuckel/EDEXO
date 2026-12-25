import { useEffect, type RefObject } from "react";

/**
 * Runs an SVG's own animations (SMIL) at `fps` steps a second instead of once per frame of the screen: a System map of
 * 44 bodies kept 32 % of the main thread busy at 165 Hz, and its bodies turn about a pixel a second. `key`: the
 * drawing it was mounted with. Nothing moves while the map is not on screen.
 */
export function useSteppedSvg(ref: RefObject<SVGSVGElement | null>, key: unknown, fps = 20): void {
  useEffect(() => {
    const svg = ref.current;
    // jsdom has no animations.
    if (!svg?.pauseAnimations) return;
    svg.pauseAnimations();
    let last = performance.now();
    const t = setInterval(() => {
      const now = performance.now();
      const step = Math.min(1000, now - last);
      last = now;
      if (document.hidden || svg.getClientRects().length === 0) return;
      svg.setCurrentTime(svg.getCurrentTime() + step / 1000);
    }, 1000 / fps);
    return () => clearInterval(t);
  }, [ref, key, fps]);
}
