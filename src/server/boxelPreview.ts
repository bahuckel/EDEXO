/**
 * One boxel for the galaxy map, its known and its predicted systems: every system number up to the highest known one,
 * with its place and its main star. Recorded places and stars first; for the rest the place and the star its address
 * gives (server/boxelPositions.ts, server/boxelStars.ts).
 */
import { MASS_CODES, parseBoxel, type PredictedStarDTO } from "../shared/boxel.js";
import type { BoxelPreviewDTO, BoxelPreviewSystemDTO } from "../shared/dto/boxelPreview.js";
import { STAR_CLASSES, STAR_NONE } from "../shared/galaxyTraits.js";
import { predictedStarLabel } from "../shared/predictedStarWords.js";
import type { IndexedSystem } from "./boxelIndexSlice.js";
import { boxelFrameFor, PREDICT_MAX_NUMBER, type BoxelPositionSet } from "./boxelPositions.js";

export function boxelPreview(o: {
  /** Any system of the boxel, or the boxel itself. */
  query: string;
  /** The numbers the commander has flown, with the main star a scan or jump named (null: neither). */
  visited: ReadonlyMap<number, string | null>;
  index: ReadonlyMap<number, IndexedSystem>;
  /** The boxel's kept look-up: every system it lists. */
  looked: ReadonlyMap<number, { mainStar: string | null }>;
  /** Seen on a plotted route or targeted: number → star class ("" when not told). */
  sighted: ReadonlyMap<number, string>;
  /** The numbers of catalogue stars: in the game they carry those names, and no system has the boxel's. */
  unnamed: ReadonlySet<number>;
  places: (upTo: number) => BoxelPositionSet;
  stars: (upTo: number, known: ReadonlyMap<number, string>) => ReadonlyMap<number, PredictedStarDTO> | null;
  lookup: BoxelPreviewDTO["lookup"];
}): BoxelPreviewDTO | null {
  const b = parseBoxel(o.query);
  if (!b) return null;
  let end = b.index ?? 0;
  for (const m of [o.visited, o.index, o.looked, o.sighted]) for (const n of m.keys()) end = Math.max(end, n);

  const recorded = new Map<number, string>();
  const note = (n: number, star: string | null | undefined) => {
    if (star && !recorded.has(n)) recorded.set(n, star);
  };
  for (const [n, star] of o.visited) note(n, star);
  for (const [n, s] of o.looked) note(n, s.mainStar);
  for (const [n, star] of o.sighted) note(n, star);
  for (const [n, s] of o.index) if (s.traits && s.traits.main !== STAR_NONE) note(n, STAR_CLASSES[s.traits.main]?.key);

  const places = o.places(end);
  const stars = end <= PREDICT_MAX_NUMBER ? o.stars(end, recorded) : null;
  const systems: BoxelPreviewSystemDTO[] = [];
  const count = { visited: 0, known: 0, predicted: 0 };
  let unplaced = 0;
  let catalogue = 0;
  const put = (n: number) => {
    // Its star is on the map under its own name.
    if (o.unnamed.has(n) && ![o.visited, o.index, o.looked, o.sighted].some((m) => m.has(n))) return void catalogue++;
    const inIndex = o.index.get(n)?.sys;
    const seen = places.positions.has(n) && !places.predicted.has(n) ? places.positions.get(n)! : null;
    const at = seen ?? (inIndex ? ([inIndex.x, inIndex.y, inIndex.z] as const) : (places.positions.get(n) ?? null));
    if (!at) return void unplaced++;
    const state = o.visited.has(n) ? "visited" : inIndex || o.looked.has(n) || o.sighted.has(n) || seen ? "known" : "predicted";
    count[state]++;
    const star = recorded.get(n);
    const guess = star ? undefined : stars?.get(n);
    systems.push({
      n,
      x: at[0],
      y: at[1],
      z: at[2],
      state,
      ...(!seen && !inIndex ? { placed: true as const } : {}),
      ...(star ? { star } : guess ? { star: predictedStarLabel(guess).short, starPredicted: true as const } : {}),
    });
  };
  if (end <= PREDICT_MAX_NUMBER) for (let n = 0; n <= end; n++) put(n);
  // Listed past what is predicted: the recorded ones only, the rest counted.
  else {
    const all = new Set([...o.visited.keys(), ...o.index.keys(), ...o.looked.keys(), ...o.sighted.keys(), ...places.positions.keys()]);
    for (const n of [...all].sort((p, q) => p - q)) put(n);
    unplaced += end + 1 - all.size;
  }
  const frame = places.frame ?? boxelFrameFor(b.prefix);
  return {
    prefix: b.prefix,
    name: b.prefix.replace(/-$/, ""),
    massCode: b.massCode,
    cubeLy: MASS_CODES[b.massCode]!.cubeLy,
    origin: frame ? [frame.origin[0], frame.origin[1], frame.origin[2]] : null,
    end,
    systems,
    ...count,
    unplaced,
    ...(catalogue ? { catalogue } : {}),
    exact: count.predicted || places.predicted.size ? places.exact : null,
    lookup: o.lookup,
  };
}
