/**
 * After the matcher: each candidate's presence probability, and the floors that push the long shots behind 'show unlikely'. Split out of snapshot.ts (code review D, 2026-09-27).
 */
import { genusShares } from "../shared/systemTriage.js";
import type {
  BodyExoState,
  ExplorationScanRecord,
  JournalHostStarObservation,
  PlanetScan,
  SpeciesDatabase,
  SpeciesMatch,
} from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import { collectOwnOrganicLockSpeciesIds } from "./organicLocks.js";
import { filterByGenusHints } from "./genusMatchUtils.js";
import { regionIndexForSystem } from "./regionMapData.js";
import { REGION_PRIOR_WEIGHT, rankSpeciesOnBody } from "./speciesLikelihood.js";
import { applyMeasuredOdds } from "./measuredOdds.js";

/**
 * klightspeed region index for the body's own system, or null when its position is not known.
 *
 * The body's system, not the focused one: the panel can be showing a body the commander has
 * flown away from, and scoring it against wherever they happen to be standing would be worse
 * than not scoring it at all.
 */
function regionIndexForBody(store: GameStateStore, b: BodyExoState, projectRoot: string): number | null {
  // A system looked up on Spansh is placed by its own coordinates, as the match context does (1.2.19 review: such a
  // body was scored with no region weighting while its region gates applied).
  const pos = store.systemPositions.get(b.systemAddress) ?? store.remoteSystems.get(b.systemAddress)?.coords;
  if (!pos) return null;
  const index = regionIndexForSystem(projectRoot, pos.x, pos.z);
  return index != null && index > 0 ? index : null;
}

/**
 * Measured presence rates for species the ranking model has no profile for, so the floor can judge
 * them too instead of treating them as "unmeasured" forever.
 *
 * Crystalline Shards (2026-09-28): over the Spansh dump, of the bio bodies meeting every Shards rule
 * (class, 20-273 K, airless or its thin atmospheres, ≥ 12,000 Ls from arrival, a companion body, no
 * O/B/remnant host), Shards was on 4,426 of 134,646 one-signal bodies (3.3 %) and 255 of 203,234 with
 * more signals (0.13 %).
 *
 * 2026-10-10, every rule at once, counted in the galaxy query database (all bodies of every system, so
 * the companion body is known): of the bodies a DSS has named the genera of, meeting class, 20-273 K,
 * ≥ 12,000 Ls, volcanism (all 5,945 Shards bodies have it), the atmospheres, 19,500 ly from the core
 * and a companion world, Shards is on 5,497 of 11,322 with one signal (48.6 %) and 400 of 6,690 with
 * more (6.0 %). Without a companion world: 0.17 % and 0.09 % (46 bodies, likely unscanned companions).
 */
const FIXED_PRESENCE_PCT: Record<string, { oneSignal: number; more: number }> = {
  crystalline_shards_crystalline_shards: { oneSignal: 48.6, more: 6 },
};

/** The measured presence for a species that has one (above), by the body's signal count; null for the rest. */
export function fixedPresencePercent(speciesId: string, biologicalSignals: number | null | undefined): number | null {
  const fixed = FIXED_PRESENCE_PCT[speciesId];
  if (!fixed) return null;
  return (biologicalSignals ?? 1) > 1 ? fixed.more : fixed.oneSignal;
}

/**
 * The ranking model's answer, written onto the matches.
 *
 * `rankSpeciesOnBody` normalises across the candidates, which answers "which one species is this".
 * The game places one genus per biological signal, so a candidate's chance of being *present* is
 * that share times the count — the same constraint step 7 applies at genus level, and the reason the
 * number calibrates. Without a signal count the share is left as it is, which under-reads on a
 * multi-signal body and is the honest thing to do when the game has not said how many are down there.
 *
 * Only the shown tier is ranked. A demoted row disagreed with a gate, and normalising it alongside
 * the others would hand it a share of a probability the panel does not offer it.
 */
export function attachPresenceProbability(
  matches: SpeciesMatch[],
  b: BodyExoState,
  scan: PlanetScan | null,
  rec: ExplorationScanRecord | null,
  journalHost: JournalHostStarObservation | null,
  root: string,
  store: GameStateStore,
  /** The system's main star (the match context's), for a measured rate that rests on it (measuredOdds.ts). */
  mainStarClass: string | null = null,
): void {
  if (!scan) return;
  const shown = matches.filter((m) => !m.unlikely);
  if (shown.length === 0) return;
  const { ranked } = rankSpeciesOnBody(shown, scan, rec, journalHost, {
    root,
    regionPrior: true,
    regionIndex: regionIndexForBody(store, b, root),
    regionPriorWeight: REGION_PRIOR_WEIGHT,
  });
  if (ranked.length === 0) return;

  const signals = b.biologicalSignals;
  const scale = signals != null && Number.isFinite(signals) && signals > 0 ? signals : 1;
  /*
    A soft band's factor (presenceFactor) weighs the row *before* the posterior is shared out, so a row
    kept at x0.02 does not take its full share of the body's probability from the others first: the
    Fumerola extremus on a lone-signal body fell from 3.3 % to 0.6 % behind rows kept that way
    (2026-10-03). The weights are renormalised to the same total.
  */
  const total = ranked.reduce((a, r) => a + r.probability, 0);
  const weighted = ranked.reduce((a, r) => a + r.probability * (r.match.presenceFactor ?? 1), 0);
  const norm = weighted > 0 ? total / weighted : 1;
  const share = (r: (typeof ranked)[number]) => r.probability * (r.match.presenceFactor ?? 1) * norm;
  const multiplier = signalMultipliers(ranked, share, scale);
  for (const r of ranked) {
    const p = Math.max(0, Math.min(1, share(r) * (multiplier.get(r.match.entry.genusDataDir) ?? scale)));
    r.match.presenceProbabilityPercent = Math.round(p * 1000) / 10;
    /*
      A measured rate is the answer for its species, not the ranking's: Crystalline Shards' profile
      holds 28 bodies, so the ranking put it at 0 % on every body that met its rules (owner,
      2026-10-09: "Crystalline Shards are getting shown at 0% all the time").
      The rate answers "are they here" before the genus is known. Once a DSS has named their genus the game has
      answered that, and the share is the chance: of the EDDN year's 2,020 Shards bodies, 1,905 read 48.6 % after the
      DSS had named them and 115 with more signals 6 % (2026-11-16).
    */
    const named = !!b.genusHints?.length && filterByGenusHints([r.match.entry], b.genusHints).length > 0;
    const fixed = named ? null : fixedPresencePercent(r.match.entry.id, b.biologicalSignals);
    if (fixed != null) r.match.presenceProbabilityPercent = fixed;
  }

  /**
   * The same posterior, normalised inside each genus instead of across the body (B3).
   *
   * After a DSS the game has named the genera, so "is Bacterium here" is settled and the only open
   * question is which Bacterium. That is this number, and it is worth computing before the DSS too —
   * it is what the answer becomes the moment the genus is confirmed.
   */
  // A soft band's factor (Bark Mounds' nebula ring, Clypeus speculumi's orbit) is part of the answer
  // to "which one of the genus" too, or a row kept at ×0.07 would take its full share after a DSS.
  const rows = ranked.map((r) => ({
    genus: r.match.entry.genusDataDir,
    probability: r.probability * (r.match.presenceFactor ?? 1),
    r,
  }));
  const shares = genusShares(rows);
  for (const row of rows) {
    const share = shares.get(row);
    row.r.match.genusSharePercent = share == null ? null : Math.round(share * 1000) / 10;
  }
  // Where the model is measurably wrong (Recepta by its sulphur dioxide, tela by atmosphere): measuredOdds.ts.
  applyMeasuredOdds(
    ranked.map((r) => r.match),
    scan,
    !!b.genusHints?.length,
    mainStarClass,
  );
}

/**
 * What each genus's shares are multiplied by to become chances, so the signals the game counted are all spent.
 *
 * A share times the signal count, clipped at 100 %, throws away whatever a dominant genus is clipped by: on a
 * 2-signal body where Bacterium cerbrus held 99 % of the posterior it read 100 % (198 % unclipped), and the Anemone
 * on the second signal read 0.7 % — under the floor, on a body Spansh's DSS lists with Anemone (2026-10-14). The
 * game places one genus per signal, so a genus whose shares reach a whole signal takes one, and the signals left
 * are shared among the other genera in proportion. Iterated until no further genus fills up; the multiplier of an
 * uncapped genus only grows, so no chance falls by this. Not to the capped genus's own siblings: one species of a
 * genus per body.
 */
export function signalMultipliers<R extends { match: SpeciesMatch }>(
  ranked: R[],
  share: (r: R) => number,
  signals: number,
): Map<string, number> {
  const byGenus = new Map<string, number>();
  for (const r of ranked) {
    const g = r.match.entry.genusDataDir;
    byGenus.set(g, (byGenus.get(g) ?? 0) + share(r));
  }
  const out = new Map<string, number>();
  const capped = new Set<string>();
  for (let guard = 0; guard <= byGenus.size; guard++) {
    const left = signals - capped.size;
    const rest = [...byGenus].filter(([g]) => !capped.has(g)).reduce((a, [, s]) => a + s, 0);
    if (left <= 0 || rest <= 0) break;
    const m = Math.max(signals, left / rest);
    let grew = false;
    for (const [g, s] of byGenus) {
      if (capped.has(g)) continue;
      out.set(g, m);
      if (s * m >= 1) {
        capped.add(g);
        grew = true;
      }
    }
    if (!grew) break;
  }
  // A genus that fills a signal reads 100 % as a whole; one already there on the plain count keeps it, as before.
  for (const g of capped) out.set(g, Math.max(signals, 1 / byGenus.get(g)!));
  return out;
}

/**
 * How likely a candidate has to be before the panel offers it as a candidate.
 *
 * One per cent (owner, 2026-10-03: "I didn't mean that we should exclude legitimate results to meet
 * that quota, give 3 results if needed ... without any misses"). It was five, the commander's line
 * for a trace gas, and on Hypi Fraae RF-Q b21-2 B 4 — icy, thin neon, 20 K, Minor Methane Magma —
 * it hid Bacterium tela at 2.6 % on a body type where tela is a third of the confirmed finds (1,534
 * bodies: scopulum 33.8, tela 33.3, acies 32.9 %). The model's chance there is wrong; the floor is what
 * turned a wrong number into a miss.
 *
 * Measured over 1,500 random confirmed Bacterium bodies and 2,960 bodies of every genus (one per
 * species per region; docs/perf/share-floor-probe.mts, share_floor_eval.py): at 5 % the floors alone
 * hid the right species on 11 and 25 of them, every Bacterium one a tela; at 1 % on 2 and 4, for
 * one wrong row more (almost always tela) on 1.4 % and 2.5 % of the bodies.
 */
export const PRESENCE_FLOOR_PCT = 1;

/**
 * Species whose own floor is lower, measured (plan 1.2.17 Part 4, 2026-10-14): on two disjoint September hold-outs of
 * the EDDN year (8,000 bodies each, signals known), the floor per species chosen on one by the fewest misses and then
 * the fewest false rows, and judged on the other (`docs/perf/formula/part4_floors.py`). These two were shown under 1 %
 * where they grew; at 0.3 % the judging sample's misses went 7 → 6 for 32 more false rows over 7,768 bodies
 * (+0.007 rows a body). Concha labiata reads 0.4-0.9 % on the high-metal bodies it is missed on.
 */
export const SPECIES_PRESENCE_FLOOR_PCT: Readonly<Record<string, number>> = {
  concha_concha_labiata: 0.3,
  brain_trees_brain_tree_lindigoticum: 0.3,
};

/** The floor this candidate is held to before a DSS. */
export function presenceFloorFor(speciesId: string): number {
  return SPECIES_PRESENCE_FLOOR_PCT[speciesId] ?? PRESENCE_FLOOR_PCT;
}

/**
 * Why a row the floors left in the list stands there, for the [?] on a [CODEX FIRST] row at 1 % or
 * less (owner, 2026-10-09). Read once the whole pipeline has run; the chance can still move after the
 * floor (the genus prior), which is one of the answers.
 */
export type FloorKept = "sampled" | "approximate" | "best" | "passed" | "genusShare" | "genusBest" | "twin" | "count";
const floorKept = new WeakMap<SpeciesMatch, { why: FloorKept; pct: number }>();
export function floorKeptReason(m: SpeciesMatch): { why: FloorKept; pct: number } | null {
  return floorKept.get(m) ?? null;
}

/**
 * The likeliest shown row of each genus a similar twin moon's DSS named (`siblingGenusHints`, review 2026-11-10 A3),
 * before this body has a DSS of its own: the twin's genus is the hint, not its species (twins differ by up to 120 K).
 * These rows keep their place: the presence floor and the genus veto pass them over.
 */
export function twinGenusRows<M extends Pick<SpeciesMatch, "entry" | "unlikely" | "presenceProbabilityPercent">>(
  matches: M[],
  b: Pick<BodyExoState, "genusHints" | "siblingGenusHints">,
): Set<M> {
  const out = new Set<M>();
  if (b.genusHints?.length || !b.siblingGenusHints?.length) return out;
  const named = new Set(filterByGenusHints(matches.map((m) => m.entry), b.siblingGenusHints).map((e) => e.genusDataDir));
  const best = new Map<string, M>();
  for (const m of matches) {
    if (m.unlikely || !named.has(m.entry.genusDataDir)) continue;
    const prev = best.get(m.entry.genusDataDir);
    if (!prev || (m.presenceProbabilityPercent ?? Infinity) > (prev.presenceProbabilityPercent ?? Infinity))
      best.set(m.entry.genusDataDir, m);
  }
  for (const m of best.values()) out.add(m);
  return out;
}

/**
 * Push the long shots behind "show unlikely".
 *
 * Reported from the field twice: an icy moon offering Fonticulua upupam at 2.6 % and a Fungoida at
 * 1.5 %, on a body where other candidates were well clear of the floor. Nothing was wrong with the
 * numbers — the panel was simply showing rows its own model had already judged.
 *
 * Three things it will not do:
 *
 *  - **Show fewer genera than the body has signals.** One signal is one genus with one species of it
 *    (owner, 2026-11-11; review 2026-11-10 A7), Brain Trees aside, several of which can grow on one body:
 *    four candidate genera for four signals are all four there, whatever the model makes of one. The best row
 *    of each genus the floor would empty comes back, likeliest first, until the count is met (signalSlots).
 *    This replaces the one-row rule of 2026-09 (a 4.7 % row beside a 100 % one was the complaint): with one
 *    signal the list still keeps one row.
 *  - **Touch an unmeasured row.** `presenceProbabilityPercent` is null when the model has no opinion
 *    — no profile, too few observed bodies. Null is "unmeasured", never "unlikely".
 *  - **Argue with the commander's own boots.** A species he has sampled on this body stays, whatever
 *    the model thinks of it.
 */
export function demoteBelowPresenceFloor(
  matches: SpeciesMatch[],
  b: BodyExoState,
  db: SpeciesDatabase,
): void {
  const confirmed = new Set(collectOwnOrganicLockSpeciesIds(b.organicGenusLocks, db));

  // Probes have named the genera, so "is Bacterium here" is settled and the presence floor has
  // nothing left to judge. "Which Bacterium" is wide open, and that is a different floor.
  if (b.genusHints?.length) {
    demoteBelowGenusShareFloor(matches, confirmed);
    return;
  }

  const shown = matches.filter((m) => !m.unlikely);
  if (shown.length === 0) return;

  const keepAtLeast = 1;
  const twin = twinGenusRows(shown, b);
  const below: SpeciesMatch[] = [];
  // Highest chance first, so the one row that survives an all-below-floor body is the best of them.
  // An unmeasured row sorts with the survivors rather than the casualties: it is not a weak claim,
  // it is no claim.
  const order = [...shown].sort(
    (x, y) => (y.presenceProbabilityPercent ?? Infinity) - (x.presenceProbabilityPercent ?? Infinity),
  );

  let kept = 0;
  for (const m of order) {
    const pct = m.presenceProbabilityPercent;
    const immune =
      pct == null ||
      !Number.isFinite(pct) ||
      m.organicAnalysisComplete === true ||
      m.approximateMatch === true ||
      confirmed.has(m.entry.id) ||
      twin.has(m);
    const floor = presenceFloorFor(m.entry.id);
    if (immune || pct >= floor || kept < keepAtLeast) {
      kept++;
      if (pct != null && Number.isFinite(pct)) {
        floorKept.set(m, {
          why:
            m.organicAnalysisComplete === true || confirmed.has(m.entry.id)
              ? "sampled"
              : m.approximateMatch === true
                ? "approximate"
                : pct >= floor
                  ? "passed"
                  : twin.has(m)
                    ? "twin"
                    : "best",
          pct,
        });
      }
      continue;
    }
    below.push(m);
  }
  // The signal count first: the best row of each genus the floor would empty, likeliest first, until it is met.
  const signals = b.biologicalSignals;
  if (signals != null && Number.isFinite(signals) && signals > 1) {
    const left = shown.filter((m) => !below.includes(m));
    for (const m of [...below]) {
      if (signalSlots(left) >= signals) break;
      const g = m.entry.genusDataDir;
      if (g !== BRAIN_TREE_DIR && left.some((o) => o.entry.genusDataDir === g)) continue;
      left.push(m);
      below.splice(below.indexOf(m), 1);
      floorKept.set(m, { why: "count", pct: m.presenceProbabilityPercent! });
    }
  }
  for (const m of below) {
    const pct = m.presenceProbabilityPercent!;
    m.unlikely = true;
    m.unlikelyReasons = [
      ...(m.unlikelyReasons ?? []),
      {
        field: "Chance here",
        detail: `${pct.toFixed(1)} % — under the ${presenceFloorFor(m.entry.id)} % this panel shows. Listed as a low-probability find rather than excluded.`,
      },
    ];
  }
}

/** Brain Trees' data folder: the one genus of which several species can grow on one body, each a signal. */
const BRAIN_TREE_DIR = "brain-tree";

/**
 * How many of a body's biological signals these rows can stand for: one per genus, one per row for Brain Trees (owner,
 * 2026-11-11: one signal is one genus, one species of it, Brain Trees aside).
 */
export function signalSlots(rows: readonly Pick<SpeciesMatch, "entry">[]): number {
  const genera = new Set<string>();
  let trees = 0;
  for (const m of rows) {
    if (m.entry.genusDataDir === BRAIN_TREE_DIR) trees++;
    else genera.add(m.entry.genusDataDir);
  }
  return genera.size + trees;
}

/**
 * How large a share of its own genus a candidate needs after a DSS.
 *
 * The same one per cent as {@link PRESENCE_FLOOR_PCT} (owner, 2026-10-03, no misses). At five it hid
 * Bacterium tela at 4.9 % on Hypi Fraae RF-Q b21-2 B 4, where it grew; over 1,500 random confirmed
 * Bacterium bodies it hid the right species on 7, all tela, and at one per cent on none, for a wrong
 * extra row (tela 15 times, cerbrus twice) on 1.1 % of the bodies. Earlier, on the commander's 609
 * confirmed species: 5 % hid two (Bacterium omentum 0.81 %, Osseus discus 4.78 %).
 */
export const GENUS_SHARE_FLOOR_PCT = 1;

/**
 * The same idea as the presence floor, for the list after a DSS.
 *
 * Reported from the field: *"I shouldn't be getting Tela as a suggestion for every single body with
 * 1 bio signal."* He was right, and the cause was this function returning early on any probed body.
 * The early return reasoned that the probes had named the genera so nothing left was a guess — true
 * of the **genus** and not of the **species**, and the panel lists species. On his own cache
 * Bacterium tela sat on 546 of 574 probed bodies (95.1 %) at a median share of its own genus of
 * **1.9 %**, while the never-probed bodies, where the floor did run, showed it on 13.7 %. One early
 * return, one species on almost every body he had actually flown to.
 *
 * `genusSharePercent` is the right number here and `presenceProbabilityPercent` is not: after a DSS
 * the genus is settled, so a species' chance of being the one down there is its share within that
 * genus. On the two bodies where tela really did grow, that share was 39.4 % and 98.0 % — the floor
 * never came near them.
 *
 * The three exemptions of the presence floor hold here for the same reasons: never empty a genus
 * (the best row in each hinted genus stays, whatever its share), never touch an unmeasured row, and
 * never argue with the commander's own boots.
 */
function demoteBelowGenusShareFloor(matches: SpeciesMatch[], confirmed: Set<string>): void {
  const shown = matches.filter((m) => !m.unlikely);
  if (shown.length === 0) return;

  const byGenus = new Map<string, SpeciesMatch[]>();
  for (const m of shown) {
    const genus = m.entry.genusDataDir;
    byGenus.set(genus, [...(byGenus.get(genus) ?? []), m]);
  }

  for (const rows of byGenus.values()) {
    // Best share first, so the row that survives a genus where nothing clears is the best of them.
    // Unmeasured sorts with the survivors: it is not a weak claim, it is no claim.
    const order = [...rows].sort(
      (x, y) => (y.genusSharePercent ?? Infinity) - (x.genusSharePercent ?? Infinity),
    );
    let kept = 0;
    for (const m of order) {
      const pct = m.genusSharePercent;
      const immune =
        pct == null ||
        !Number.isFinite(pct) ||
        m.organicAnalysisComplete === true ||
        m.approximateMatch === true ||
        confirmed.has(m.entry.id);
      if (immune || pct >= GENUS_SHARE_FLOOR_PCT || kept < 1) {
        kept++;
        if (pct != null && Number.isFinite(pct)) {
          floorKept.set(m, {
            why:
              m.organicAnalysisComplete === true || confirmed.has(m.entry.id)
                ? "sampled"
                : m.approximateMatch === true
                  ? "approximate"
                  : pct >= GENUS_SHARE_FLOOR_PCT
                    ? "genusShare"
                    : "genusBest",
            pct,
          });
        }
        continue;
      }
      m.unlikely = true;
      m.unlikelyReasons = [
        ...(m.unlikelyReasons ?? []),
        {
          field: "Share of its genus",
          detail:
            `${pct.toFixed(1)} % of ${m.entry.genus || m.entry.genusDataDir} here — under the ` +
            `${GENUS_SHARE_FLOOR_PCT} % this panel shows once the genus is confirmed. Listed as a ` +
            `low-probability find rather than excluded.`,
        },
      ];
    }
  }
}

/**
 * A species the commander has sampled on this body belongs in the list, banner and all.
 *
 * The owner, on Bacterium omentum at `Synookooe WW-F b55-0 A 2 a`: *"keep the [unlikely] banner
 * after the name. But do not continue to hide it in the unlikely list if the user scans it, it
 * should go into candidate species with the [unlikely] banner."*
 *
 * He is right, and the reason is that the two facts are not in competition. "Unlikely" is the app's
 * opinion about a body it has never stood on; a sample is the commander's own boots. Collapsing the
 * row behind "show unlikely (N)" after he has proved it is there makes the panel argue with him —
 * and the species he has to hunt for hardest is exactly the one worth not hiding.
 *
 * So the demotion is **kept**: `unlikely` stays true, `unlikelyReasons` stays, and the banner still
 * says which gate it failed. Only where the row is *filed* changes. That is deliberate — the reason
 * it was demoted is usually the interesting part. Omentum's codex row lists Neon and this body is
 * Methane, which the corpus says happens in 1 of 22 observed bodies; the banner is how he finds out
 * the codex is narrow rather than the app being broken.
 *
 * Runs after every demotion pass, because it is about the final verdict rather than any one gate.
 * `exoDataConsistencyAlerts` still reports the mismatch: the row being visible does not make the
 * codex list right.
 */
export function markSampledDespiteUnlikely(
  matches: SpeciesMatch[],
  b: BodyExoState,
  db: SpeciesDatabase,
): void {
  for (const m of sampledRows(matches, b, db)) if (m.unlikely) m.sampledHere = true;
}

/**
 * The rows of species sampled on this body. A Log already resolves the species, so `organicAnalysisComplete` is too
 * strict a test: one sample is proof the plant is on the body, whatever the remaining two would add.
 */
function sampledRows(matches: SpeciesMatch[], b: BodyExoState, db: SpeciesDatabase): SpeciesMatch[] {
  const sampled = new Set(collectOwnOrganicLockSpeciesIds(b.organicGenusLocks, db));
  if (sampled.size === 0) return [];
  return matches.filter((m) => sampled.has(m.entry.id) || m.organicAnalysisComplete === true);
}

/** A plant sampled here is there: 100 %, whatever the app gave it (kept on the row). After every pass that reads chances. */
export function settleSampledChances(matches: SpeciesMatch[], b: BodyExoState, db: SpeciesDatabase): void {
  for (const m of sampledRows(matches, b, db)) {
    m.chanceBeforeSample = m.presenceProbabilityPercent ?? null;
    m.presenceProbabilityPercent = 100;
  }
}

/** The app's own chance for a row, also when a sample has settled it: what a judge of the predictions reads. */
export function predictedChance(m: Pick<SpeciesMatch, "presenceProbabilityPercent" | "chanceBeforeSample">): number | null {
  return (m.chanceBeforeSample !== undefined ? m.chanceBeforeSample : m.presenceProbabilityPercent) ?? null;
}
