/**
 * One boxel's systems (shared/boxel.ts): which the commander has flown, which the galaxy index knows
 * and what was recorded there, and what the boxel as a whole tends to grow.
 */
import {
  boxelIndexOf,
  MASS_CODES,
  parseBoxel,
  type BoxelDTO,
  type BoxelRowDTO,
  type BoxelTableDTO,
  type BoxelNotableDTO,
  type BoxelBodyCheckDTO,
  type BoxelStarCheckDTO,
  type BoxelTableRowDTO,
  type PredictedStarDTO,
  type PreviousBoxelDTO,
  type SavedBoxelDTO,
} from "../shared/boxel.js";
import { TIER_DSS, TIER_FSS } from "./bioIndex.js";
import type { BoxelIndexReader, IndexedSystem, TraitBits } from "./boxelIndexSlice.js";
import { BODY_TRAITS, STAR_CLASSES, STAR_NONE, starClassIndex } from "../shared/galaxyTraits.js";
import type { BoxelLookupRecord } from "./boxelLookup.js";
import type { ArrivalStarScan } from "../shared/stellarClass.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { heliumRichShare, type BoxelHelium } from "../shared/heliumRich.js";
import { knownPlanetaryNebula } from "./planetaryNebulae.js";
import { metalHeliumShare, withMetal, type BoxelMetal } from "../shared/metallicity.js";
import {
  bodyCheckSummary,
  checkBoxelBodies,
  planetMixOf,
  predictedMixWeights,
  sharpenByBoxel,
  withHolds,
  type BodyCheckSystem,
} from "../shared/planetOdds.js";
import { sharpenBioByBoxel } from "../shared/bioByAgePath.js";
import { bioOddsByAge, holdsByAge, planetOddsByAge } from "../shared/systemAgeClass.js";
import type { HoldsAt } from "./systemHolds.js";
import type { SystemHolds } from "../shared/systemHolds.js";
import type { MassCode } from "../shared/boxelAdvice.js";
import { starTypeShort } from "../shared/starTypeNames.js";
import { loadMainGiants, mainGiantOf } from "./mainGiants.js";
import { getProjectRoot } from "./paths.js";
import { RARE_STAR_KEYS } from "../shared/rareStars.js";

/** Body traits (shared/galaxyTraits.ts BODY_TRAITS) that are gas giants, as the planet odds count them. */
const GAS_GIANT_TRAITS: ReadonlySet<string> = new Set(["gg1", "gg2", "gg3", "gg4", "gg5", "gg_water_life", "gg_ammonia_life", "helium_gg", "water_giant"]);

/*
  No cap in practice (ticket T-MVS9JTOP-A782, owner 2026-10-31: "some boxels have above 10000 systems, there should
  be functionally no cap"). It was 2,000, and a core boxel past -1999 could not be extended: the end was cut back to
  -1999 and "Extend to" did nothing. In Spansh's galaxy 2.29 million boxels go past -1999 (mass codes c to g), the
  longest to -17,719 (a d boxel). The table draws only the rows in view; this only keeps a mistyped number from
  listing millions of rows.
*/
export const BOXEL_MAX_ROWS = 100_000;

/** A visited system: its name, or `[systemAddress, name]` when the address is known (for the stats). */
export type VisitedSystem = string | readonly [number, string];

/** What the commander found in one system he visited: bodies scanned and notable ones. */
export type SystemStats = (systemAddress: number) => { bodies: { scanned: number; total: number | null }; notable: number };

/** name, address (or null) of a visited entry. */
export function visitedEntry(v: VisitedSystem): { name: string; addr: number | null } {
  return typeof v === "string" ? { name: v, addr: null } : { name: v[1], addr: v[0] };
}

export function boxelSystems(opts: {
  query: string;
  end: number | null;
  /** The galaxy index's systems of the boxel (server/boxelIndexSlice.ts); null without an index. */
  index: BoxelIndexReader | null;
  visited: Iterable<VisitedSystem>;
  speciesName: (id: string) => string;
  stats?: SystemStats;
}): BoxelDTO | null {
  const b = parseBoxel(opts.query);
  if (!b) return null;
  const mine = new Set<number>();
  const addrOf = new Map<number, number>();
  for (const v of opts.visited) {
    const { name, addr } = visitedEntry(v);
    const n = boxelIndexOf(name, b.prefix);
    if (n == null) continue;
    mine.add(n);
    if (addr != null) addrOf.set(n, addr);
  }
  const known = new Map<number, NonNullable<BoxelRowDTO["known"]>>();
  if (opts.index) {
    for (const [n, { sys: s }] of opts.index.known(b.prefix)) {
      known.set(n, {
        species: s.species.map(opts.speciesName),
        bodyCount: s.bodyCount,
        signals: (s.tiers & (TIER_FSS | TIER_DSS)) !== 0 || s.species.length > 0,
      });
    }
  }
  const highest = Math.max(b.index ?? 0, ...mine, ...known.keys());
  const end = Math.min(BOXEL_MAX_ROWS - 1, Math.max(0, opts.end ?? highest));
  const rows: BoxelRowDTO[] = [];
  for (let n = 0; n <= end; n++) {
    const addr = addrOf.get(n);
    const st = addr != null && opts.stats ? opts.stats(addr) : null;
    rows.push({
      n,
      name: `${b.prefix}${n}`,
      visited: mine.has(n),
      ...(addr != null ? { systemAddress: addr } : {}),
      known: known.get(n) ?? null,
      ...(st ? { bodies: st.bodies, notable: st.notable } : {}),
    });
  }
  const tally = new Map<string, number>();
  for (const k of known.values())
    for (const sp of new Set(k.species)) tally.set(sp, (tally.get(sp) ?? 0) + 1);
  const mass = MASS_CODES[b.massCode]!;
  return {
    query: opts.query,
    sector: b.sector,
    boxel: b.boxel,
    massCode: b.massCode,
    cubeLy: mass.cubeLy,
    prefix: b.prefix,
    end,
    rows,
    visitedCount: rows.filter((r) => r.visited).length,
    knownCount: rows.filter((r) => r.known).length,
    common: [...tally]
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, 8)
      .map(([name, systems]) => ({ name, systems })),
    noIndex: opts.index == null,
  };
}

/** What the journals say about one flown system (server/boxelFacts.ts). */
export interface JournalSystemFacts {
  mainStar: string | null;
  otherStars: string[];
  starClasses: string[];
  bodies: { scanned: number; total: number | null };
  notables: BoxelNotableDTO[];
  bodyTypes: string[];
  bio: { signals: number; species: string[] };
}

/**
 * Species from two sources, once each: "Concha labiata" (the app's name) and "Concha Labiata" (a
 * journal or Spansh) are one species. The first spelling seen is kept.
 */
function mergeSpecies(...lists: string[][]): string[] {
  const out = new Map<string, string>();
  for (const l of lists) for (const s of l) if (!out.has(s.toLowerCase())) out.set(s.toLowerCase(), s);
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

/** A star class key ("K") for the index's class position, or null. */
const classKeyAt = (i: number): string | null => STAR_CLASSES[i]?.key ?? null;

/** The index's facts for one ordinal: star classes and the bit-flagged notables and body types. */
function indexFacts(traits: TraitBits | null | undefined) {
  if (!traits) return null;
  const main = traits.main === STAR_NONE ? null : classKeyAt(traits.main);
  const stars: string[] = [];
  for (let b = 0; b < STAR_CLASSES.length; b++) if (traits.stars & (1 << b)) stars.push(STAR_CLASSES[b]!.key);
  const bodyTypes: string[] = [];
  for (let b = 0; b < BODY_TRAITS.length; b++) if (traits.bodies & (1 << b)) bodyTypes.push(BODY_TRAITS[b]!.key);
  const has = (k: string) => bodyTypes.includes(k);
  const notables: BoxelNotableDTO[] = [];
  if (has("elw")) notables.push({ kind: "earthlike", n: null });
  if (has("ww")) notables.push({ kind: "water", n: null });
  if (has("aw")) notables.push({ kind: "ammonia", n: null });
  // Exact class only (owner): the bit is never set from a Helium-rich gas giant (shared/galaxyTraits.ts).
  if (has("helium_gg")) notables.push({ kind: "helium", n: null });
  // One bit for every terraformable body: with an Earth-like, water or ammonia world it may be that one.
  if (has("terraformable") && !notables.length) notables.push({ kind: "terraformable", n: null });
  return {
    mainStar: main,
    // The index's giant bit in words (it does not say which of the stars it is).
    otherStars: stars.filter((k) => k !== main).map((k) => (k === "SG" ? "giant or supergiant" : k)),
    starClasses: main ? [main, ...stars.filter((k) => k !== main)] : stars,
    bodyTypes,
    notables,
  };
}

/**
 * The Boxels screen's table (owner, 2026-10-05): every system of every ticked saved boxel, -0 up to
 * its end, in one list, so one filter runs over all of them. Flown systems from the journals; the
 * rest from the galaxy index (bio-index species and body count, system-traits stars and bodies).
 */
export function boxelTable(opts: {
  boxels: SavedBoxelDTO[];
  /** The galaxy index's systems of each boxel, with their traits (server/boxelIndexSlice.ts); null without an index. */
  index: BoxelIndexReader | null;
  visited: Iterable<VisitedSystem>;
  speciesName: (id: string) => string;
  /** systemAddress → what the journals say about it. */
  journal?: (systemAddress: number) => JournalSystemFacts;
  /** systemAddress → when he last arrived there. */
  visitedAt?: (systemAddress: number) => string | null;
  /** The boxel's Spansh look-up (server/boxelLookup.ts), when there is one. */
  lookup?: (prefix: string) => BoxelLookupRecord | null;
  /** Systems on routes he plotted (the NavRoute finder's list): name and the star class NavRoute.json gave. */
  routed?: Iterable<{ name: string; starClass: string }>;
  /** systemAddress → the arrival star as he scanned it (null: no such scan). */
  arrival?: (systemAddress: number) => ArrivalStarScan | null;
  /**
   * The stars a boxel's addresses predict (server/boxelStars.ts), given his scans of its arrival stars by system
   * number; null when they cannot be predicted. Shown only where no main star is recorded.
   */
  stars?: (
    b: SavedBoxelDTO,
    scans: ReadonlyMap<number, ArrivalStarScan>,
    /** System number → its main star as the index, a Spansh look-up or a plotted route has it (mass codes f to h). */
    known: ReadonlyMap<number, string>,
  ) => ReadonlyMap<number, PredictedStarDTO> | null;
  /** Those predictions checked against the same scans (server/boxelStars.ts `boxelStarCheck`); null: none to check. */
  starCheck?: (
    b: SavedBoxelDTO,
    scans: ReadonlyMap<number, ArrivalStarScan>,
    known: ReadonlyMap<number, string>,
  ) => Omit<BoxelStarCheckDTO, "boxelId"> | null;
  /**
   * System number and what is known of it → what such a system holds (server/systemHolds.ts), for a boxel whose
   * addresses are known; null: not known. Shown on systems not flown with no bodies or no biology recorded.
   */
  holds?: (b: SavedBoxelDTO) => ((n: number, at: HoldsAt) => SystemHolds | null) | null;
  /** What an unscanned system likely holds, by its dice (shared/planetOdds.ts); null for a boxel not placed. */
  planetOdds?: (b: SavedBoxelDTO) => ((n: number) => NonNullable<BoxelTableRowDTO["planetOdds"]> | null) | null;
  /**
   * The helium mark (shared/heliumRich.ts): systemAddress → the helium his gas giant scans there read (null: none);
   * and a boxel's helium from those of his systems, else the shipped file's (server/boxelHelium.ts).
   */
  systemHelium?: (systemAddress: number) => number | null;
  boxelHelium?: (b: SavedBoxelDTO, mine: readonly number[]) => BoxelHelium | null;
  /**
   * The boxel's metallicity (shared/metallicity.ts): his arrival-star scans' temperature factor there, else the shipped
   * file's (server/boxelMetal.ts); null where neither knows it.
   */
  metal?: (b: SavedBoxelDTO, scans: ReadonlyMap<number, ArrivalStarScan>, known: ReadonlyMap<number, string>) => BoxelMetal | null;
  /** A system's dice: birth mass and age path (shared/systemDice.ts); null for a boxel whose frame is not known. */
  dice?: (b: SavedBoxelDTO) => ((n: number) => NonNullable<BoxelTableRowDTO["dice"]> | null) | null;
  /** Where he is (the journals' position), for each row's distance; null: not known. */
  here?: Vec3 | null;
  /**
   * A boxel's system positions, seen and predicted (server/boxelPositions.ts `boxelPositionSet`), by system number;
   * `predicted` names the predicted ones.
   */
  positions?: (b: SavedBoxelDTO) => { positions: ReadonlyMap<number, Vec3>; predicted: ReadonlySet<number> } | null;
  /** A boxel's catalogue star numbers (server/boxelPositions.ts `catalogueNumbersOf`): real stars, not rolled. */
  catalogue?: (b: SavedBoxelDTO) => ReadonlySet<number> | null;
}): BoxelTableDTO {
  const lookups: BoxelTableDTO["lookups"] = [];
  const starChecks: BoxelStarCheckDTO[] = [];
  const bodyChecks: BoxelBodyCheckDTO[] = [];
  const visited = [...opts.visited].map(visitedEntry);
  const rows: BoxelTableRowDTO[] = [];
  const tally = new Map<string, number>();
  const routed = [...(opts.routed ?? [])];
  for (const b of opts.boxels) {
    const onRoute = new Map<number, string>();
    for (const r of routed) {
      const n = boxelIndexOf(r.name, b.prefix);
      if (n != null) onRoute.set(n, r.starClass);
    }
    const mine = new Map<number, number | null>();
    for (const v of visited) {
      const n = boxelIndexOf(v.name, b.prefix);
      if (n != null && (v.addr != null || !mine.has(n))) mine.set(n, v.addr);
    }
    const known: ReadonlyMap<number, IndexedSystem> = opts.index?.known(b.prefix) ?? new Map();
    const looked = opts.lookup?.(b.prefix) ?? null;
    let predictedStars: ReadonlyMap<number, PredictedStarDTO> | null = null;
    let metal: BoxelMetal | null = null;
    if (opts.stars) {
      const scans = new Map<number, ArrivalStarScan>();
      for (const [n, addr] of mine) {
        const scan = addr != null ? opts.arrival?.(addr) : null;
        if (scan) scans.set(n, scan);
      }
      // What others recorded of the boxel's main stars: in mass codes f to h they show its age window.
      const recorded = new Map<number, string>();
      for (const [n, cls] of onRoute) if (cls.trim()) recorded.set(n, cls.trim());
      for (const [n, k] of known) {
        const star = indexFacts(k.traits)?.mainStar;
        if (star) recorded.set(n, star);
      }
      for (const [n, l] of Object.entries(looked?.systems ?? {})) if (l.mainStar) recorded.set(Number(n), l.mainStar);
      predictedStars = opts.stars(b, scans, recorded);
      metal = opts.metal?.(b, scans, recorded) ?? null;
      const check = scans.size ? opts.starCheck?.(b, scans, recorded) : null;
      if (check) starChecks.push({ boxelId: b.id, ...check });
    }
    const skipped = new Set(b.skipped);
    const holdsOf = opts.holds?.(b) ?? null;
    const planetsOf = opts.planetOdds?.(b) ?? null;
    // The boxel's helium: what his gas giant scans in its systems read, else the file's (owner 2026-12-01).
    const heliumMine = [...mine.values()].flatMap((addr) => {
      const he = addr != null ? (opts.systemHelium?.(addr) ?? null) : null;
      return he != null ? [he] : [];
    });
    const boxelCode = parseBoxel(`${b.prefix}0`)?.massCode ?? null;
    if (!metal && !opts.stars) metal = opts.metal?.(b, new Map(), new Map()) ?? null;
    /*
      The boxel's helium: his gas giant scans, else the file's (owner 2026-12-01); with neither, its metallicity says it
      for the very metal-rich boxels (plan-1.4.5 §1d: the top band's systems with a gas giant hold a helium-rich
      one 37-67 % of the time).
    */
    let helium = opts.boxelHelium?.(b, heliumMine) ?? null;
    let heliumGg = helium ? heliumRichShare(helium.helium, helium.systems) : null;
    if (heliumGg == null && metal && boxelCode) {
      const share = metalHeliumShare(boxelCode, metal.factor);
      if (share != null) {
        helium = { helium: helium?.helium ?? 0, systems: metal.witnesses, from: "metal" };
        heliumGg = share;
      }
    }
    // Planet odds moved by the boxel's metallicity (shared/metallicity.ts), before the boxel's known systems sharpen.
    const metalOf = <T extends NonNullable<BoxelTableRowDTO["planetOdds"]>>(o: T): T =>
      metal && boxelCode ? (withMetal(o, boxelCode, metal) as T) : o;
    const diceOf = opts.dice?.(b) ?? null;
    const catalogueNs = opts.catalogue?.(b) ?? null;
    const here = opts.here ?? null;
    const where = here ? (opts.positions?.(b) ?? null) : null;
    const foundAny = !!looked && Object.keys(looked.systems).length > 0;
    if (looked)
      lookups.push({
        boxelId: b.id,
        fetchedAt: looked.fetchedAt,
        complete: looked.complete,
        systems: Object.keys(looked.systems).length,
        highest: Math.max(-1, ...Object.keys(looked.systems).map(Number)),
        ...(looked.source ? { source: looked.source } : {}),
      });
    /*
      The highest system anything knows (owner, 2026-10-06, after SHBOXSEARCH's "gaps"): below it every
      number exists for mass codes a-g; h boxels have gaps, so nothing is inferred there.
    */
    const gapless = boxelCode !== "h";
    const highestKnown = Math.max(
      -1,
      ...mine.keys(),
      ...known.keys(),
      ...onRoute.keys(),
      ...(looked ? Object.keys(looked.systems).map(Number) : []),
    );
    const firstRow = rows.length;
    for (let n = 0; n <= b.end; n++) {
      const flown = mine.has(n);
      const addr = mine.get(n) ?? null;
      const k = known.get(n);
      const sys = k?.sys ?? null;
      const idx = k ? indexFacts(k.traits) : null;
      const indexSpecies = sys ? sys.species.map(opts.speciesName) : [];
      const indexSeen = sys ? (sys.tiers & (TIER_FSS | TIER_DSS)) !== 0 || sys.species.length > 0 : false;
      const j = flown && addr != null && opts.journal ? opts.journal(addr) : null;
      let row: BoxelTableRowDTO = {
        boxelId: b.id,
        boxel: b.boxel,
        sector: b.sector,
        n,
        name: `${b.prefix}${n}`,
        flown,
        skipped: !flown && skipped.has(n),
        visitedAt: addr != null ? (opts.visitedAt?.(addr) ?? null) : null,
        systemAddress: addr ?? looked?.systems[String(n)]?.id64 ?? null,
        from: null,
        mainStar: null,
        otherStars: [],
        starClasses: [],
        bodies: null,
        notables: [],
        bodyTypes: [],
        bio: null,
      };
      if (!flown && onRoute.has(n)) row.onRoute = true;
      if (j) {
        const species = mergeSpecies(indexSpecies, j.bio.species);
        row = {
          ...row,
          from: "journal",
          mainStar: j.mainStar ?? idx?.mainStar ?? null,
          otherStars: j.otherStars,
          starClasses: j.starClasses.length ? j.starClasses : (idx?.starClasses ?? []),
          bodies: j.bodies,
          notables: j.notables,
          bodyTypes: j.bodyTypes,
          bio: {
            signals: j.bio.signals,
            seen: j.bio.signals > 0 || species.length > 0 || indexSeen,
            species,
          },
        };
      } else if (looked?.systems[String(n)]) {
        // Spansh has every body, so it is read before the index; the index may add EDAstro's species.
        const l = looked.systems[String(n)]!;
        row = {
          ...row,
          from: "lookup",
          ...(looked.source ? { lookupFrom: looked.source } : {}),
          mainStar: l.mainStar,
          otherStars: l.otherStars,
          starClasses: l.starClasses,
          // 0: the look-up has the system but none of its bodies (EDSM never does): not known, not a system of none.
          bodies: l.bodyCount > 0 ? { scanned: null, total: l.bodyCount } : null,
          notables: l.notables,
          bodyTypes: l.bodyTypes,
          bio: {
            signals: null,
            seen: indexSeen || l.species.length > 0,
            species: mergeSpecies(indexSpecies, l.species),
          },
        };
      } else if (sys) {
        row = {
          ...row,
          from: "index",
          // The index keeps a giant main star under its letter; the giants file names it ("M giant").
          mainStar: ((g) => (g ? starTypeShort(g) : (idx?.mainStar ?? null)))(mainGiantOf(loadMainGiants(getProjectRoot()), sys?.id64)),
          otherStars: idx?.otherStars ?? [],
          starClasses: idx?.starClasses ?? [],
          bodies: sys.bodyCount ? { scanned: null, total: sys.bodyCount } : null,
          notables: idx?.notables ?? [],
          bodyTypes: idx?.bodyTypes ?? [],
          bio: { signals: null, seen: indexSeen, species: indexSpecies },
        };
      } else if (!flown && onRoute.has(n)) {
        // Only the main star's class: NavRoute.json names nothing else.
        const cls = onRoute.get(n)!.trim();
        const i = starClassIndex(cls);
        row = { ...row, from: "route", mainStar: cls ? starTypeShort(cls) : null, starClasses: i >= 0 ? [STAR_CLASSES[i]!.key] : [] };
      }
      /*
        Not on Spansh only when its search listed the boxel at all: a look-up that found none of it
        cannot tell an undiscovered boxel from a search that missed it, so it marks nothing.
      */
      if (!flown && looked?.complete && foundAny && !looked.systems[String(n)]) {
        row.notOnSpansh = true;
        if (looked.source) row.lookupFrom = looked.source;
      }
      /*
        A catalogue star's number (owner's test flight 2026-12-02): a real star named by its catalogue, so nothing
        carries this name and nothing of the dice is its own. It gets its distance and no odds, dice or star.
      */
      if (!flown && row.from == null && catalogueNs?.has(n)) {
        row.catalogue = true;
        const p = where?.positions.get(n);
        if (p && here) row.ly = Math.round(Math.hypot(p[0] - here[0], p[1] - here[1], p[2] - here[2]) * 10) / 10;
        rows.push(row);
        continue;
      }
      if (!flown && row.from == null && gapless && n < highestKnown) row.gap = true;
      const pn = knownPlanetaryNebula(getProjectRoot(), row.name);
      if (pn) row.nebula = pn.label ?? "";
      const predictedStar = row.mainStar == null ? predictedStars?.get(n) : undefined;
      if (predictedStar) row.predictedStar = predictedStar;
      // What such systems hold, by its star, the boxel's metallicity and its dice, where nobody recorded it.
      const bioOpen = !row.bio?.seen && !row.bio?.species.length;
      if (holdsOf && !flown && (bioOpen || !row.bodies)) {
        const holds = holdsOf(n, {
          star: row.mainStar,
          predicted: row.predictedStar ? predictedMixWeights(row.predictedStar) : undefined,
          metal,
          // A body count only where it is surely a honk's: "bodies found so far" would make the system look bare.
          bodies: row.from === "lookup" && looked?.systems[String(n)]?.honked ? (row.bodies?.total ?? null) : null,
        });
        if (holds) {
          row.holds = holds;
          if (bioOpen)
            row.bioOdds = { chance: holds.bio, average: holds.average.bio, ...(holds.path ? { path: holds.path } : {}), ...(holds.third ? { third: holds.third } : {}) };
        }
      }
      // Its dice, flown or not (the optional Birth mass and Age columns).
      if (diceOf) {
        const dice = diceOf(n);
        if (dice) row.dice = dice;
      }
      // Nothing known of its bodies: what systems with its dice hold (owner 2026-12-01).
      if (planetsOf && !flown && !row.bodies) {
        const planets = planetsOf(n);
        if (planets) {
          // Planets or none, by the main star seen (index, route) or predicted (owner 2026-12-02).
          const mix = boxelCode ? planetMixOf(boxelCode, row.mainStar, row.predictedStar ? predictedMixWeights(row.predictedStar) : undefined) : null;
          row.planetOdds = withHolds(metalOf(mix ? { ...planets, mix } : planets), row.holds);
        }
      }
      // A helium-rich boxel: how often such a system has a helium-rich gas giant, with its own gas giant chance.
      if (helium && heliumGg != null && !flown && !row.bodies) {
        const share = Math.round(heliumGg * (row.planetOdds?.gasGiantShare ?? 1) * 100) / 100;
        row.heliumRich = { ...helium, helium: Math.round(helium.helium * 100) / 100, ggShare: heliumGg, share };
      }
      const p = where?.positions.get(n);
      if (p && here) {
        row.ly = Math.round(Math.hypot(p[0] - here[0], p[1] - here[1], p[2] - here[2]) * 10) / 10;
        if (where!.predicted.has(n)) row.lyPredicted = true;
      }
      rows.push(row);
      for (const sp of new Set(indexSpecies)) tally.set(sp, (tally.get(sp) ?? 0) + 1);
    }
    /*
      Biology is partly a boxel's own too (shared/bioByAgePath.ts sharpenBioByBoxel): his systems scanned whole, whose
      biology signals are known, sharpen the chance of the ones nobody recorded. Spansh's look-up and the galaxy index
      are left out: a species they do not list is no sign of none (the index lists only systems with biology).
    */
    if (holdsOf) {
      const known: { chance: number; hasBio: boolean }[] = [];
      for (let i = firstRow; i < rows.length; i++) {
        const r = rows[i]!;
        const total = r.bodies?.total;
        if (r.from !== "journal" || total == null || (r.bodies?.scanned ?? 0) < total || r.bio?.signals == null) continue;
        const odds = holdsOf(r.n, { star: r.mainStar, metal });
        if (odds) known.push({ chance: odds.bio, hasBio: r.bio.signals > 0 || r.bio.species.length > 0 });
      }
      if (known.length && boxelCode)
        for (let i = firstRow; i < rows.length; i++) {
          const r = rows[i]!;
          if (r.bioOdds) r.bioOdds = sharpenBioByBoxel(boxelCode as MassCode, r.bioOdds, known);
        }
    }
    if (planetsOf) {
      const known: BodyCheckSystem[] = [];
      for (let i = firstRow; i < rows.length; i++) {
        const r = rows[i]!;
        const total = r.bodies?.total;
        if (total == null || !(r.from === "lookup" || (r.from === "journal" && (r.bodies?.scanned ?? 0) >= total))) continue;
        const own = planetsOf(r.n);
        const odds = own ? withHolds(metalOf(own), holdsOf?.(r.n, { star: r.mainStar, metal })) : null;
        if (odds)
          known.push({
            odds,
            bodies: total,
            hasGasGiant: r.bodyTypes.some((t) => GAS_GIANT_TRAITS.has(t)),
            n: r.n,
            star: r.mainStar,
            judged: r.from === "journal",
          });
      }
      // His whole scans, each judged from the boxel's other known systems (plan-1.4.5 §1).
      const judged = boxelCode ? checkBoxelBodies(boxelCode, known, heliumGg == null, metal) : [];
      if (judged.length) bodyChecks.push(bodyCheckSummary(b.id, judged));
      if (known.length)
        for (let i = firstRow; i < rows.length; i++) {
          const r = rows[i]!;
          if (!r.planetOdds) continue;
          // Boxels hold alike beyond their dice: his fully scanned systems and the look-up sharpen the odds of the
          // rest. The galaxy index alone is left out (its systems are the ones with biology, which hold more bodies).
          r.planetOdds = sharpenByBoxel(r.planetOdds, known, heliumGg == null);
          if (r.heliumRich) r.heliumRich.share = Math.round(r.heliumRich.ggShare * r.planetOdds.gasGiantShare * 100) / 100;
        }
    }
    /*
      How young each unflown system is, by its dice and the boxel's age window (shared/systemAgeClass.ts, owner
      2026-12-02): very young d and e systems hold far fewer planets and less biology. Last, on top of the boxel's
      sharpening, which reads the dice odds alone.
    */
    if (boxelCode === "d" || boxelCode === "e")
      for (let i = firstRow; i < rows.length; i++) {
        const r = rows[i]!;
        const age = r.predictedStar?.ageClass;
        if (!age) continue;
        if (r.bioOdds && r.holds?.bodies == null) r.bioOdds = bioOddsByAge(r.bioOdds, boxelCode, age);
        if (r.holds) r.holds = holdsByAge(r.holds, boxelCode, age);
        if (r.planetOdds) {
          r.planetOdds = planetOddsByAge(r.planetOdds, boxelCode, age);
          if (r.holds) r.planetOdds.valuableShare = r.holds.valuable;
          if (r.heliumRich) r.heliumRich.share = Math.round(r.heliumRich.ggShare * r.planetOdds.gasGiantShare * 100) / 100;
        }
      }
  }
  return {
    boxels: opts.boxels,
    rows,
    common: [...tally]
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, 8)
      .map(([name, systems]) => ({ name, systems })),
    noIndex: opts.index == null,
    lookups,
    ...(starChecks.length ? { starChecks } : {}),
    ...(bodyChecks.length ? { bodyChecks } : {}),
  };
}

/**
 * Star classes that make a boxel worth a return (owner: "star types"): the rare ones (shared/rareStars.ts; owner
 * 2026-12-05: B and neutron stars were here, 1 in 65 and 1 in 22 main stars; white dwarfs left out).
 */
const RARE_STARS = RARE_STAR_KEYS;
/** How much each notable kind weighs in "notable first". */
const NOTABLE_WEIGHT: Record<string, number> = {
  helium: 10,
  green: 6,
  earthlike: 5,
  ammonia: 4,
  water: 3,
  terraformable: 1,
};

/**
 * History a page at a time, newest first (owner, 2026-10-06: "go through the journal log from newest to
 * oldest … a loading circle … as older systems are loaded"). Grouping every flown system by boxel is
 * cheap; what the journals say about each system (notables, stars, species) is read only for the boxels
 * on the page. `query` matches the boxel, its sector or the system last flown there.
 */
export function previousBoxelsPage(opts: {
  visited: Iterable<VisitedSystem>;
  visitedAt: (systemAddress: number) => string | null;
  journal: (systemAddress: number) => JournalSystemFacts;
  sinceIso: string | null;
  savedPrefixes: ReadonlySet<string>;
  query?: string;
  offset: number;
  limit: number;
}): { items: PreviousBoxelDTO[]; total: number } {
  const groups = new Map<string, { last: string | null; lastName: string; visited: VisitedSystem[]; sector: string; boxel: string }>();
  for (const v of opts.visited) {
    const { name, addr } = visitedEntry(v);
    const b = parseBoxel(name);
    if (!b || b.index == null) continue;
    const key = b.prefix.toLowerCase();
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { last: null, lastName: name, visited: [], sector: b.sector, boxel: b.boxel }));
    g.visited.push(v);
    const at = addr != null ? opts.visitedAt(addr) : null;
    if (at && (!g.last || at > g.last)) {
      g.last = at;
      g.lastName = name;
    }
  }
  const q = (opts.query ?? "").trim().toLowerCase();
  const kept = [...groups.values()]
    .filter((g) => !opts.sinceIso || (g.last != null && g.last >= opts.sinceIso))
    .filter(
      (g) =>
        !q ||
        g.boxel.toLowerCase().includes(q) ||
        g.sector.toLowerCase().includes(q) ||
        g.lastName.toLowerCase().includes(q),
    )
    .sort((x, y) => (y.last ?? "").localeCompare(x.last ?? ""));
  const page = kept.slice(Math.max(0, opts.offset), Math.max(0, opts.offset) + Math.max(1, opts.limit));
  const items = previousBoxels({ ...opts, visited: page.flatMap((g) => g.visited), sinceIso: null }).sort(
    (x, y) => (y.lastVisit ?? "").localeCompare(x.lastVisit ?? ""),
  );
  return { items, total: kept.length };
}

/**
 * Every boxel the commander has flown through (owner, 2026-10-05: all of them, notable first), last
 * visit within `sinceIso` when given. A system with no recorded arrival time counts only under All.
 */
export function previousBoxels(opts: {
  visited: Iterable<VisitedSystem>;
  visitedAt: (systemAddress: number) => string | null;
  journal: (systemAddress: number) => JournalSystemFacts;
  sinceIso: string | null;
  savedPrefixes: ReadonlySet<string>;
}): PreviousBoxelDTO[] {
  const groups = new Map<
    string,
    {
      b: NonNullable<ReturnType<typeof parseBoxel>>;
      systems: { n: number; addr: number | null; name: string; at: string | null }[];
    }
  >();
  for (const v of opts.visited) {
    const { name, addr } = visitedEntry(v);
    const b = parseBoxel(name);
    if (!b || b.index == null) continue;
    const key = b.prefix.toLowerCase();
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { b, systems: [] }));
    g.systems.push({ n: b.index, addr, name, at: addr != null ? opts.visitedAt(addr) : null });
  }
  const out: PreviousBoxelDTO[] = [];
  for (const [key, { b, systems }] of groups) {
    const last = systems.reduce((x, y) => ((y.at ?? "") > (x.at ?? "") ? y : x));
    if (opts.sinceIso && !(last.at && last.at >= opts.sinceIso)) continue;
    const count = new Map<string, number>();
    const rare = new Set<string>();
    const species = new Set<string>();
    let bioSignals = 0;
    for (const s of systems) {
      if (s.addr == null) continue;
      const f = opts.journal(s.addr);
      for (const x of f.notables) count.set(x.kind, (count.get(x.kind) ?? 0) + (x.n ?? 1));
      for (const k of f.starClasses) if (RARE_STARS.has(k)) rare.add(k);
      for (const sp of f.bio.species) species.add(sp);
      bioSignals += f.bio.signals;
    }
    const notables = [...count].map(([kind, n]) => ({ kind, n }) as BoxelNotableDTO);
    const score =
      notables.reduce((t, x) => t + (NOTABLE_WEIGHT[x.kind] ?? 1) * (x.n ?? 1), 0) +
      2 * rare.size +
      species.size;
    out.push({
      prefix: b.prefix,
      boxel: b.boxel,
      sector: b.sector,
      flown: new Set(systems.map((s) => s.n)).size,
      highest: Math.max(...systems.map((s) => s.n)),
      lastVisit: last.at,
      lastSystem: last.name,
      notables,
      bioSignals,
      species: [...species].sort(),
      rareStars: STAR_CLASSES.map((c) => c.key).filter((k) => rare.has(k)),
      score,
      saved: opts.savedPrefixes.has(key),
    });
  }
  return out.sort((x, y) => y.score - x.score || (y.lastVisit ?? "").localeCompare(x.lastVisit ?? ""));
}
