/**
 * How a boxel's height shifts its main stars (docs/plan-01122026-queue.md item 4, "hunt by predicted stars", after
 * item 1's wall): a boxel centred 1,024 ly or more from the galaxy's plane has the old boxels' wide age window
 * (shared/stellarClass.ts windowKindAt), so its heavy stars are dead by now — neutron stars, white dwarfs and black
 * holes several times commoner, the living ones rarer. The factor is a type's share among a kind's boxels against its
 * share over the whole mass code, from Spansh's systems with bodies known (24 M of mass code d alone;
 * docs/perf/procgen-sample-01122026/hunt_height_spansh.py): mass code d's neutron stars 7.0 % in the disc, 41.7 % out
 * there; e's 6.4 / 59.2 %; f's black holes 16.7 / 71.7 %; h's Wolf-Rayets 35.8 / 22.7 %. EDDN's year agrees in
 * direction (its disc neutron share is inflated by neutron-route jumps). A type a kind does not list keeps 1.
 */
import type { MassCode } from "./boxelAdvice.js";
import { windowKindAt, type WindowKind } from "./stellarClass.js";
import { STAR_GROUPS, starGroupOfTarget } from "./starGroups.js";

// prettier-ignore
const FACTOR: Readonly<Record<MassCode, Readonly<Record<WindowKind, Readonly<Record<string, number>>>>>> = {
  a: { disc: { TTS: 1.0, M: 1.01, L: 1.01, T: 1.0, Y: 1.0 }, wide: { TTS: 0.31, M: 0.01, L: 0.13, T: 1.14, Y: 1.71 } },
  b: { disc: { TTS: 1.02, K: 0.99, M: 1.0, L: 1.0, giant: 1.0 }, wide: { TTS: 0.4, K: 1.24, M: 1.01, L: 0.93, giant: 0.93 } },
  c: { disc: { TTS: 1.03, G: 1.0, K: 1.0, M: 1.0 }, wide: { TTS: 0.58, G: 1.02, K: 1.0, M: 1.0 } },
  d: { disc: { N: 0.54, D: 0.0, TTS: 1.12, A: 1.11, F: 1.1, G: 1.08, K: 1.06, M: 1.06, L: 1.06, giant: 0.21 }, wide: { N: 3.17, D: 5.69, TTS: 0.42, A: 0.47, F: 0.51, G: 0.64, K: 0.74, M: 0.71, L: 0.72, giant: 4.69 } },
  e: { disc: { N: 0.24, H: 0.24, AeBe: 1.41, TTS: 1.21, B: 1.37, A: 1.35, G: 1.25, giant: 0.5 }, wide: { N: 2.21, H: 2.22, AeBe: 0.35, TTS: 0.67, B: 0.41, A: 0.44, G: 0.59, giant: 1.79 } },
  f: { disc: { N: 0.0, H: 0.33, AeBe: 1.89, TTS: 1.36, O: 1.98, B: 1.83, giant: 0.73 }, wide: { N: 1.59, H: 1.4, AeBe: 0.47, TTS: 0.78, O: 0.42, B: 0.51, giant: 1.16 } },
  g: { disc: { H: 0.82, AeBe: 1.17, TTS: 1.12, O: 1.12, B: 1.23, K: 0.28 }, wide: { H: 1.51, AeBe: 0.52, TTS: 0.66, O: 0.65, B: 0.34, K: 3.02 } },
  h: { disc: { H: 0.73, W: 1.18, AeBe: 1.41, TTS: 1.35, O: 1.18, B: 1.17, K: 0.77, M: 0.84, giant: 1.15 }, wide: { H: 1.38, W: 0.75, AeBe: 0.43, TTS: 0.51, O: 0.75, B: 0.76, K: 1.32, M: 1.22, giant: 0.78 } },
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

/** The factor for a main star type `starName` in a boxel of mass code `code` centred `centreY` ly up; 1 if none. */
export function starHeightFactor(code: MassCode, centreY: number, starName: string): number {
  const key = starKeyOfName(starName);
  if (!key) return 1;
  return FACTOR[code]?.[windowKindAt(centreY)]?.[key] ?? 1;
}
