/**
 * How a boxel's height shifts its main stars (docs/plan-01122026-queue.md item 4, "hunt by predicted stars", after
 * item 1's wall): a boxel whose low corner is 1,000 ly or more from the galaxy's plane has the old boxels' wide age
 * window (shared/stellarClass.ts windowKindOfCorner; until 2026-12-04 the centre's 1,024 ly, windowKindAt, which put
 * the h boxels from -1,305 ly in the disc: refitted then, docs/perf/1.4.5/hunt_height_lowcorner.py, h's black holes
 * in the disc 0.05 where they were 0.73, its Wolf-Rayets 1.64 / 0.75), so its heavy stars are dead by now — neutron
 * stars, white dwarfs and black holes several times commoner, the living ones rarer. The factor is a type's share among a kind's boxels against its
 * share over the whole mass code, from Spansh's systems with bodies known (24 M of mass code d alone;
 * docs/perf/procgen-sample-01122026/hunt_height_spansh.py): mass code d's neutron stars 7.0 % in the disc, 41.7 % out
 * there; e's 6.4 / 59.2 %; f's black holes 16.7 / 71.7 %; h's Wolf-Rayets 35.8 / 22.7 %. EDDN's year agrees in
 * direction (its disc neutron share is inflated by neutron-route jumps). A type a kind does not list keeps 1.
 */
import { MASS_CODE_LETTERS, type MassCode } from "./boxelAdvice.js";
import { windowKindOfCorner, type WindowKind } from "./stellarClass.js";
import { STAR_GROUPS, starGroupOfTarget } from "./starGroups.js";

// prettier-ignore
const FACTOR: Readonly<Record<MassCode, Readonly<Record<WindowKind, Readonly<Record<string, number>>>>>> = {
  a: { disc: { TTS: 1.0, M: 1.01, L: 1.01, T: 1.0, Y: 1.0 }, wide: { TTS: 0.31, M: 0.01, L: 0.14, T: 1.15, Y: 1.69 } },
  b: { disc: { TTS: 1.02, K: 0.99, M: 1.0, L: 1.0, giant: 1.0 }, wide: { TTS: 0.4, K: 1.23, M: 1.01, L: 0.92, giant: 0.94 } },
  c: { disc: { TTS: 1.03, G: 1.0, K: 1.0, M: 1.0 }, wide: { TTS: 0.59, G: 1.02, K: 1.0, M: 1.0 } },
  d: { disc: { N: 0.54, D: 0.0, TTS: 1.12, A: 1.11, F: 1.1, G: 1.08, K: 1.06, M: 1.06, L: 1.06, giant: 0.21 }, wide: { N: 3.17, D: 5.69, TTS: 0.42, A: 0.47, F: 0.51, G: 0.64, K: 0.74, M: 0.71, L: 0.72, giant: 4.69 } },
  e: { disc: { N: 0.24, H: 0.24, AeBe: 1.41, TTS: 1.21, B: 1.37, A: 1.35, G: 1.25, giant: 0.5 }, wide: { N: 2.21, H: 2.22, AeBe: 0.35, TTS: 0.67, B: 0.41, A: 0.44, G: 0.59, giant: 1.79 } },
  f: { disc: { N: 0.0, H: 0.32, AeBe: 1.98, TTS: 1.33, O: 1.99, B: 1.81, giant: 0.9 }, wide: { N: 1.66, H: 1.45, AeBe: 0.35, TTS: 0.78, O: 0.34, B: 0.46, giant: 1.07 } },
  g: { disc: { H: 0.3, AeBe: 1.72, TTS: 1.69, O: 1.45, B: 1.64, K: 0.04 }, wide: { H: 1.6, AeBe: 0.38, TTS: 0.41, O: 0.61, B: 0.45, K: 1.83 } },
  h: { disc: { H: 0.05, W: 1.64, AeBe: 2.52, TTS: 1.86, O: 1.61, B: 1.58, K: 0.0, M: 0.0, giant: 1.55 }, wide: { H: 1.36, W: 0.75, AeBe: 0.42, TTS: 0.67, O: 0.77, B: 0.78, K: 1.38, M: 1.38, giant: 0.79 } },
};

/**
 * The key of a main star type in Spansh's words, as the hunt's Stars filter lists them ("Neutron Star", "White
 * Dwarf (DA) Star", "A (Blue-White) Star" …); a filter that names a family ("White Dwarf") gives the family's key.
 * Null for what the table does not split (a supermassive black hole counts with the black holes).
 */
export function starKeyOfName(name: string): string | null {
  const t = name.trim();
  // A whole family (`group:wolf-rayet`): its commonest member's key, or none (shared/starGroups.ts).
  const group = starGroupOfTarget(t);
  if (group) return STAR_GROUPS.find((g) => g.key === group)!.heightKey;
  if (/^neutron/i.test(t)) return "N";
  if (/black hole/i.test(t)) return "H";
  if (/^white dwarf/i.test(t)) return "D";
  if (/^wolf-rayet/i.test(t)) return "W";
  if (/^herbig/i.test(t)) return "AeBe";
  if (/^t tauri/i.test(t)) return "TTS";
  if (/giant/i.test(t) || /^(C|CN|CJ|CH|CHd|S-type|MS-type) Star$/i.test(t)) return "giant";
  const m = /^([OBAFGKMLTY]) \(/.exec(t);
  return m ? m[1]! : null;
}

/**
 * The factor for a main star type `starName` in a boxel of mass code `code` centred `centreY` ly up; 1 if none. The
 * kind goes by the boxel's low corner: half a cube (10 ly × 2^code) under the centre.
 */
export function starHeightFactor(code: MassCode, centreY: number, starName: string): number {
  const key = starKeyOfName(starName);
  if (!key) return 1;
  const i = (MASS_CODE_LETTERS as readonly string[]).indexOf(code);
  const originY = i < 0 ? centreY : centreY - 5 * 2 ** i;
  return FACTOR[code]?.[windowKindOfCorner(originY)]?.[key] ?? 1;
}
