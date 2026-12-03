/**
 * "Where could this plant be, in places nobody has looked?"
 *
 * The counterpart to `galaxyValueSearch.ts`, and the difference between them is the whole point.
 * That one lists **sightings**: somebody landed, logged a species, and the codex recorded it. This
 * one lists **shortlists**: nobody has landed, and the body's own physics say the app would offer
 * that species if the commander were standing there reading their FSS.
 *
 * The owner's words for it: *"someone might have just FSS-ed the place and left without scanning any
 * plant or DSS-ing the planet, but when we have atmosphere, gravity, temperatures and so on, and we
 * know if its landable, we can pretty easily determine if there is going to be plant X… what we do
 * in the main UI of the map, just sector/region/galaxy wide."*
 *
 * ## Gates, not ranking — and the UI has to say so
 *
 * A row here means the species survived the same criteria the body panel applies, un-demoted. It
 * does **not** mean the plant is there. The codex criteria are deliberately wider than the observed
 * envelope: in the first Hawking's Gap run one hit sat at 0.280 g where the Fonticulua fluctus
 * *profile* tops out at 0.273. A shortlist of places worth the detour, never a promise.
 *
 * The posterior is not used and cannot be. `presenceProbabilityPercent` is normalised against the
 * other candidates on the body and leans on the commander's own observation history; ranking ten
 * million strangers' bodies by it would read as precision this has no right to.
 *
 * ## Why a region at a time
 *
 * A region is a search; the galaxy is a coffee break. The owner asked for it this way — *"To make
 * it faster, can we just search a certain sector or region?"* Measured on the built file:
 *
 * ```
 *   Hawking's Gap      201,131 systems    400,598 bio bodies
 *     one species                                    1.2 s
 *     a whole genus                                  5.3 s
 *   Inner Orion Spur 1,571,628 systems  3,212,561 bio bodies   <- the largest, by a long way
 *     one species                                    5-7 s
 *     a whole genus                                   26 s
 * ```
 *
 * ## Three things make that possible
 *
 * **A cheap gate first.** Landability and the numeric bands the wanted species declare, read
 * straight off the fixed-stride record. It is deliberately a *superset* of the matcher's: the bands
 * are widened by {@link NUMERIC_GATE_TOLERANCE}, the same slack `rangeFit` allows before it calls a
 * value "out", so nothing the matcher would have accepted can be discarded before it gets there. A
 * speed-up, not a second opinion.
 *
 * **Only the wanted species.** `matchDatabaseToScan` weighs all 108 against every body, which
 * measured 23 s for one small region and threw 107 verdicts away each time.
 * `speciesMatchesCriteria` is the same function it calls per entry, so the gates are identical.
 *
 * **Bounded storage.** Stratum across Inner Orion Spur matches 357,089 bodies in 234,807 systems;
 * holding those as DTOs was just under a gigabyte for a list that shows two hundred. The counters
 * stay exact and only the nearest few hundred systems are kept, so nearest-first is still exact —
 * the walk covers the whole region and only the losers are dropped.
 *
 * And it yields to the event loop as it goes, because 26 seconds of uninterrupted work would stop
 * the journal watcher and the websocket with it.
 *
 * ## Units
 *
 * The dump records gravity in Earth gees and pressure in atmospheres; the journal writes m/s² and
 * pascals. So `SurfaceGravity` is multiplied back up by `EARTH_G_MS2` on the way in, because the
 * matcher's first move is to divide it again — pass the gees straight through and a 2.5 g world
 * reads as 0.255 g, which is not an error, just a different planet.
 *
 * Pressure goes back to the journal's pascals the same way: the matcher reads `SurfacePressure`
 * through `journalPressureToAtm`, which divides by one atmosphere (it no longer guesses the unit).
 * `matchContext.surfacePressureAtm` is set here in atmospheres, explicitly.
 */

export { atmosphereTypeFromDump, planetClassFromDump } from "./galaxyBodyScanGates.js";
export type { GalaxyBodyScanQuery } from "./galaxyBodyScanGates.js";
export { clearGalaxyRegionNamesCache, galaxyRegions, hostStarClassesOf } from "./galaxyBodyScanRows.js";
export { galaxyBodyScan } from "./galaxyBodyScanRun.js";
