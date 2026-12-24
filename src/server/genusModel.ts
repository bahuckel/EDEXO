/**
 * Which genera a body carries before a DSS, from every fact its scan and its system's scans hold.
 *
 * The passes before this one know a body by its class, atmosphere, temperature, gravity, pressure, volcanism and host
 * star. The DSS genus lists say more decides it. On rocky moons with thin CO2, Concha is on some 85 % just inside a
 * certain distance from their planet and on 15 % just outside it (the limit moves in as the planet's mass goes up).
 * Fonticulua is on 96 % of the icy argon bodies under stars up to 8,000 million years old and on 28 % of those over
 * 10,000, where a planet with a second signal has Electricae instead nine times out of ten.
 *
 * `data/exomastery/genus-model.json` holds one small set of boosted trees per genus, fitted on the genus lists of 2.8
 * million mapped bodies of the Spansh dump (docs/perf/1.4.10/genus: columns.py, fit.py, pack.py). A DSS names every
 * genus, so nobody's choice of landing is in it. takeoverPower.ts turns the chances into this body's, with exactly as
 * many genera present as there are signals.
 *
 * A fact the app does not have is "not known", not zero: the fit saw bodies with their stars, orbit, place or make-up
 * blanked, so a body whose stars nobody scanned yet reads about as well as before this model.
 *
 * The file: `facts` names the numbers in order, `edges` the limits the trees ask about for each. A tree is a row of
 * three-byte records, a branch before its left and then its right side:
 *   branch  fact number (+128 when "not known" goes left) · limit number (left when at or under it) · records to the right side
 *   leaf    127 · value × `scale` as a signed 16-bit number, low byte first
 * and starts with 254 and its length in records. The leaves of a genus's trees add up to its log-odds.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ATM_TO_PA, AU_METERS, EARTH_G_MS2, SOLAR_RADIUS_METERS } from "../shared/journalPhysics.js";
import { atmosphereCompositionKey } from "../shared/scanAtmosphereMatch.js";
import type { ExplorationScanRecord, PlanetScan } from "../shared/types.js";
import { atmosphereKey, bodyFacts } from "./genusBodySplit.js";
import { genusPriorKey } from "./genusPrior.js";
import { parseJournalParentEntry } from "./orbitUtils.js";
import { regionIndexForSystem } from "./regionMapData.js";
import { mainStarOf } from "./speciesSystemStars.js";

interface ModelFile {
  formatVersion: number;
  facts: string[];
  edges: number[][];
  scale: number;
  /** By {@link genusPriorKey}: its trees, base64. */
  genera: Record<string, string>;
  /** By kind of body (`kind|gas`, the numbers below): each fact's middle value, for "why this chance". */
  typical: Record<string, (number | null)[]>;
}
interface Model extends Omit<ModelFile, "genera"> {
  genera: Map<string, Uint8Array>;
}

let cache: { root: string; model: Model | null } | null = null;

export function clearGenusModelCache(): void {
  cache = null;
}

/** atob, not Buffer: the website runs this file in the browser. */
function bytesOf(base64: string): Uint8Array {
  const text = atob(base64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function load(root: string): Model | null {
  if (cache?.root === root) return cache.model;
  let model: Model | null = null;
  try {
    const p = path.join(root, "data", "exomastery", "genus-model.json");
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, "utf8")) as Partial<ModelFile>;
      if (j.formatVersion === 1 && Array.isArray(j.facts) && j.edges?.length === j.facts.length && j.scale && j.genera) {
        model = {
          ...(j as ModelFile),
          typical: j.typical ?? {},
          genera: new Map(Object.entries(j.genera).map(([g, b]) => [g, bytesOf(b)])),
        };
      }
    }
  } catch {
    model = null;
  }
  cache = { root, model };
  return model;
}

// ---- the facts, exactly as docs/perf/1.4.10/genus/columns.py derives them ----

const KINDS = ["rocky", "hmc", "metal-rich", "rocky-ice", "icy"];
const GASES = [
  "none", "carbon dioxide", "carbon dioxide-rich", "sulphur dioxide", "ammonia", "water", "water-rich", "oxygen", "nitrogen",
  "methane", "methane-rich", "argon", "argon-rich", "neon", "neon-rich", "helium", "silicate vapour",
];
const VOLCANISM = ["silicate", "metallic", "rocky", "carbon dioxide", "water", "ammonia", "methane", "nitrogen"];
const STARS = ["O", "B", "A", "F", "G", "K", "M", "L", "T", "Y", "TTS", "AeBe", "C", "S", "W", "D", "N", "H"];
const PARENTS = ["Star", "Planet", "Null"];
/** The gases of the air's make-up, by {@link atmosphereCompositionKey}. */
const AIR: Record<string, string> = {
  a_carbon: "carbondioxide", a_sulphur: "sulphurdioxide", a_ammonia: "ammonia", a_methane: "methane", a_nitrogen: "nitrogen",
  a_argon: "argon", a_neon: "neon", a_oxygen: "oxygen", a_water: "water", a_helium: "helium",
};
const GRAVITATIONAL_CONSTANT = 6.674e-11;
const EARTH_MASS_KG = 5.972e24;
/** The galactic centre's distance from Sol along z, ly. */
const CORE_Z = 25_900;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
const known = (i: number) => (i < 0 ? NaN : i);

/** The star's class as a number, in the order of {@link STARS}; giants and white dwarfs' letters fold into their class. */
function starNumber(starType: string | undefined): number {
  const t = (starType ?? "").trim();
  if (!t) return NaN;
  if (/^(TTS|AeBe)$/.test(t)) return STARS.indexOf(t);
  if (/^(D|W|N|H|C)/.test(t)) return STARS.indexOf(t[0]!);
  if (t === "MS" || t === "S") return STARS.indexOf("S");
  if (/^supermassive/i.test(t)) return STARS.indexOf("H");
  return known(STARS.indexOf(t[0]!));
}

function volcanismLevel(v: string): number {
  if (!v || v.includes("no volcanism")) return 0;
  return v.includes("minor") ? 1 : v.includes("major") ? 3 : 2;
}

export interface GenusModelInputs {
  scan: PlanetScan;
  rec: ExplorationScanRecord | null;
  /** Every record of the system, by body id. */
  byId: Map<number, ExplorationScanRecord>;
  coords: { x: number; y: number; z: number } | null;
  signals: number;
  root: string;
}

/** The body's facts by name; NaN for what the scans do not say. */
export function genusModelFacts(i: GenusModelInputs): Record<string, number> {
  const { scan, rec, byId, coords } = i;
  const f: Record<string, number> = {};
  f.kind = known(KINDS.indexOf(bodyFacts(scan).type ?? ""));
  const gas = atmosphereKey(scan.AtmosphereType);
  f.gas = known(GASES.indexOf(gas === "no atmosphere" ? "none" : gas));
  const volcanism = (scan.Volcanism ?? rec?.volcanism ?? "").toLowerCase();
  f.volc = VOLCANISM.findIndex((k) => volcanism.includes(k)) + 1;
  f.level = volcanismLevel(volcanism);
  f.t = num(scan.SurfaceTemperature);
  f.g = num(scan.SurfaceGravity) / EARTH_G_MS2;
  f.p = num(scan.SurfacePressure) / ATM_TO_PA;
  f.R = num(scan.radius ?? rec?.radius) / 1000;
  f.m = num(scan.MassEM ?? rec?.massEM);

  // The orbit, and by Kepler what it goes round: log10 of the distance in AU and of that body's mass in Earth masses.
  const orbit = num(scan.SemiMajorAxis ?? rec?.semiMajorAxis);
  const period = Math.abs(num(scan.OrbitalPeriod ?? rec?.orbitalPeriod));
  const log = (v: number) => (v > 0 ? Math.log10(v) : NaN);
  f.la = log(orbit / AU_METERS);
  f.lm = log((4 * Math.PI ** 2 * orbit ** 3) / (GRAVITATIONAL_CONSTANT * period ** 2) / EARTH_MASS_KG);
  f.q = f.la + 0.42 * f.lm;
  f.e = num(scan.Eccentricity ?? rec?.eccentricity);
  f.rot = Math.abs(num(scan.RotationPeriod ?? rec?.rotationPeriod)) / 86_400;
  f.dist = num(scan.distanceFromArrivalLs ?? rec?.distanceFromArrivalLs);
  const parents = (Array.isArray(rec?.parents) ? rec.parents : []).map(parseJournalParentEntry).filter((p) => p != null);
  f.parent = parents.length ? known(PARENTS.indexOf(parents[0]!.kind)) : NaN;
  f.moon = parents.some((p) => p.kind === "Planet") ? 1 : 0;

  const star = (pre: "h" | "s", r: ExplorationScanRecord | undefined) => {
    f[`${pre}_type`] = starNumber(r?.starType);
    f[`${pre}_age`] = num(r?.ageMy);
    f[`${pre}_mass`] = num(r?.stellarMass);
    f[`${pre}_rad`] = num(r?.radius) / SOLAR_RADIUS_METERS;
    f[`${pre}_temp`] = num(r?.surfaceTemperature);
  };
  const host = parents.find((p) => p.kind === "Star");
  star("h", host ? byId.get(host.id) : undefined);
  star("s", mainStarOf(byId));

  const air = new Map<string, number>();
  for (const a of scan.atmosphereComposition ?? []) air.set(atmosphereCompositionKey(a.Name ?? a.name ?? ""), num(a.Percent ?? a.percent));
  for (const [k, name] of Object.entries(AIR)) f[k] = air.size ? (air.get(name) ?? 0) : NaN;
  const solid = scan.composition ?? rec?.composition;
  f.c_rock = num(solid?.Rock) * 100;
  f.c_metal = num(solid?.Metal) * 100;
  f.c_ice = num(solid?.Ice) * 100;

  f.x = num(coords?.x);
  f.y = num(coords?.y);
  f.z = num(coords?.z);
  f.rc = Math.hypot(f.x, f.z - CORE_Z);
  f.region = (coords ? regionIndexForSystem(i.root, coords.x, coords.z) : null) ?? NaN;
  f.n = Math.min(9, Math.trunc(i.signals));
  return f;
}

const NOT_KNOWN = 255;
const LEAF = 127;

/** Each fact's place among its limits: how many it is over. */
function placeAmongEdges(model: Model, facts: Readonly<Record<string, number>>): Uint8Array {
  return Uint8Array.from(model.facts, (name, i) => {
    const v = facts[name];
    if (v === undefined || !Number.isFinite(v)) return NOT_KNOWN;
    const edges = model.edges[i]!;
    let lo = 0;
    let hi = edges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (v <= edges[mid]!) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  });
}

function logOddsOf(trees: Uint8Array, place: Uint8Array): number {
  let sum = 0;
  for (let start = 0; start < trees.length; start += 3 * (1 + trees[start + 1]! + 256 * trees[start + 2]!)) {
    let at = start + 3;
    while ((trees[at]! & 127) !== LEAF) {
      const v = place[trees[at]! & 127]!;
      const left = v === NOT_KNOWN ? trees[at]! > 127 : v <= trees[at + 1]!;
      at += left ? 3 : 3 * trees[at + 2]!;
    }
    sum += ((trees[at + 1]! | (trees[at + 2]! << 8)) << 16) >> 16;
  }
  return sum;
}

/** The log-odds that this genus is on the body, its rivals not counted; null without the file or for a genus it lacks. */
export function genusModelLogOdds(root: string, genus: string, facts: Readonly<Record<string, number>>): number | null {
  const model = load(root);
  const trees = model?.genera.get(genusPriorKey(genus));
  return model && trees ? logOddsOf(trees, placeAmongEdges(model, facts)) / model.scale : null;
}

/** What a reader can check on the body, and the model's facts behind it. */
const REASONS: { facts: string[]; words: (f: Readonly<Record<string, number>>) => string }[] = [
  { facts: ["h_age", "s_age"], words: (f) => `star's age ${round(first(f.h_age, f.s_age), 0)} My` },
  { facts: ["la", "lm", "q", "e"], words: (f) => (f.moon ? `orbit ${distance(f.la!)} from its planet` : `orbit ${distance(f.la!)}`) },
  { facts: ["h_type", "h_mass", "h_rad", "h_temp", "s_type", "s_mass", "s_rad", "s_temp"], words: (f) => `its star${starWords(f)}` },
  { facts: ["t"], words: (f) => `temperature ${round(f.t!, 0)} K` },
  { facts: ["g", "R", "m"], words: (f) => `gravity ${round(f.g!, 2)} g and size` },
  { facts: ["p"], words: (f) => `pressure ${round(f.p!, 4)} atm` },
  { facts: ["volc", "level"], words: (f) => (f.volc ? `volcanism: ${VOLCANISM[f.volc - 1]}` : "no volcanism") },
  { facts: Object.keys(AIR), words: () => "the gases in the air" },
  { facts: ["c_rock", "c_metal", "c_ice"], words: () => "rock, metal and ice in the crust" },
  { facts: ["x", "y", "z", "rc", "region"], words: () => "where the system is" },
  { facts: ["dist"], words: (f) => `${round(f.dist!, 0)} Ls from arrival` },
  { facts: ["rot"], words: (f) => `rotation ${round(f.rot!, 1)} d` },
];
const first = (...vs: (number | undefined)[]) => vs.find((v) => v !== undefined && Number.isFinite(v)) ?? NaN;
const round = (v: number, digits: number) => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** A log10 distance in AU, in Ls while it is short. */
const distance = (log10Au: number) => {
  const ls = (10 ** log10Au * AU_METERS) / 299_792_458;
  return ls < 100 ? `${round(ls, 2)} Ls` : `${round(ls, 0)} Ls`;
};
const starWords = (f: Readonly<Record<string, number>>) => {
  const i = first(f.h_type, f.s_type);
  return Number.isFinite(i) ? ` (${STARS[i]})` : "";
};

/** Smallest nudge worth a line, as chanceWhy.ts. */
const MIN_NUDGE = 0.2;

/**
 * Why this genus here: for each fact, how much the log-odds would change if the body had the usual value for its class
 * and atmosphere, strongest first. A fact nobody knows is not a reason.
 */
export function genusModelReasons(
  root: string,
  genus: string,
  facts: Readonly<Record<string, number>>,
  most = 3,
): { label: string; weight: number }[] {
  const model = load(root);
  const usual = model?.typical[`${facts.kind}|${facts.gas}`];
  const here = genusModelLogOdds(root, genus, facts);
  if (!model || !usual || here == null) return [];
  const out: { label: string; weight: number }[] = [];
  for (const r of REASONS) {
    if (!r.facts.some((k) => Number.isFinite(facts[k]))) continue;
    const other = { ...facts };
    for (const k of r.facts) if (Number.isFinite(facts[k])) other[k] = usual[model.facts.indexOf(k)] ?? NaN;
    const nudge = here - genusModelLogOdds(root, genus, other)!;
    if (Math.abs(nudge) >= MIN_NUDGE) out.push({ label: r.words(facts), weight: Math.round(nudge * 10) / 10 });
  }
  return out.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, most);
}
