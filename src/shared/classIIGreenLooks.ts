/**
 * The two looks of a green class II gas giant (docs/ggg-class2-look-20122026.md §9.24-§9.25; owner 2026-12-21: "use the
 * two green looks in the look model").
 *
 * A class II below 250 K is always nudged: its clouds are drawn from a hidden temperature T' in 250-280 K, and exactly
 * two 32-bit values put a rung of that ladder on the 270 K crack:
 *  - T' = 270.000000: the bottom layer is green. On the System map a white disc with a few specks or one thin streak
 *    (pink 0.00-0.49 % of the disc); the palette's green and pink stay in its lowest quarter, which only storm cores
 *    reach. Measured on the owner's Braisoo HD-Q d6-11 9 palette (§9.24).
 *  - T' = 258.333344: the second layer is green. Pink belts with green dots and streaks inside (pink 6.8-18.9 %): the
 *    green is twice as wide and the pink reaches the middle of the colour ramp.
 * The pink is the game's palette spline overshooting above the green stop, towards the body colour; below it the
 * palette darkens green to brown (§9.25).
 *
 * Which look each catalogued class II has was sorted on ED-GGG's System map pictures (2026-12-10, by eye and by the
 * pink share of the disc, 15 of 15 the same). Aucoths JA-J c11-0 ABC 5 has no picture and is left out.
 */

/** The bottom layer green. */
export const CLASS_II_GREEN_BOTTOM_K = 270;
/** The second layer green: the 32-bit value whose second rung rounds to 270 K. */
export const CLASS_II_GREEN_SECOND_K = Math.fround(258.333344);

const BOTTOM = [
  "Boelts XH-C c29-854 AB 1",
  "Cryaa Ain ZJ-R e4-4 A 3",
  "Pru Thae BF-C c27-1 1",
  "Noijo YG-T d4-97 A 1",
  "Plieliae SM-C c29-11 B 3",
  "Graea Hypue BX-U b6-0 AB 3",
  "Braisoo HD-Q d6-11 9",
  "Blaa Phoe NP-T c5-198 4",
  "Phrio Phoea DM-U c19-5 6",
];
const SECOND = [
  "Syrive KR-W d1-144 6",
  "Flyue Bloae QN-Y c2-0 C 1",
  "Slegi DH-J d10-27 5",
  "Dryoea Prao FH-S d5-3063 9",
  "Blu Thua IS-B c13-6 2",
  "Juenoea JN-J d9-7667 AB 5",
];

const BY_NAME: ReadonlyMap<string, number> = new Map([
  ...BOTTOM.map((n) => [n.toLowerCase(), CLASS_II_GREEN_BOTTOM_K] as const),
  ...SECOND.map((n) => [n.toLowerCase(), CLASS_II_GREEN_SECOND_K] as const),
]);

/** A catalogued green class II's hidden temperature (270 or 258.333344 K), by body name; null for any other body. */
export function classIIGreenTempK(bodyName: string | null | undefined): number | null {
  return bodyName ? (BY_NAME.get(bodyName.trim().toLowerCase()) ?? null) : null;
}
