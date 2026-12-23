/*
  Lists as long as their place allows (owner, 2026-12-23: "HUD goes outside of the screen", a long list in one slot of
  the d3d11 HUD). The cockpit copy is told how tall it can be before it leaves the screen (electron/hudCockpit.cjs, from
  the DLL's own measurement); while it is taller, every list shows fewer rows and says how many are left out. One limit
  for all lists, so the longest gives way first. The overlay windows and the phone have no such height and no limit.
*/

/** The most rows one list shows anyway (the Candidates setting's maximum). */
const MOST_ROWS = 30;
/** Less spare height than this fits no further row, so it is not tried. */
const ROW_PX = 14;

let cap = Infinity;
/** How soon more rows are looked for again: "+1 more" is as tall as the row, so the page's height does not tell. */
const LOOK_AGAIN_MS = 2000;
/** Where the last look for more rows ended, and when. */
let full: { cap: number; height: number; max: number; at: number } | null = null;

/** The rows a list may show now: Infinity while the page fits its place. */
export function rowCap(): number {
  return cap;
}

/** The most rows with which the page is no taller than `max` css px (null: no limit). At least one row each. */
export function fitRows(page: { height: () => number; draw: () => void }, max: number | null): void {
  const put = (n: number) => {
    if (n === cap) return;
    cap = n;
    page.draw();
  };
  if (!max || !(max > 0)) {
    full = null;
    return put(Infinity);
  }
  const height = page.height();
  let fits = 1;
  let tooMany: number;
  if (height > max) {
    if (cap <= 1) return;
    tooMany = Math.min(cap, MOST_ROWS + 1);
  } else {
    if (cap === Infinity) return;
    const same = full && full.cap === cap && full.height === height && full.max === max;
    if (full && Date.now() - full.at < LOOK_AGAIN_MS && (same || height + ROW_PX > max)) return;
    fits = cap;
    put(Infinity);
    if (page.height() <= max) return;
    tooMany = MOST_ROWS + 1;
  }
  while (tooMany - fits > 1) {
    const mid = Math.floor((fits + tooMany) / 2);
    put(mid);
    if (page.height() > max) tooMany = mid;
    else fits = mid;
  }
  put(fits);
  full = { cap: fits, height: page.height(), max, at: Date.now() };
}
