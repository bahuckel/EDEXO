/**
 * The header artwork's colours, in one plain object that can be sent to a worker. Two sets (Options › Look › Header
 * picture): `real` takes them from what the game says of the place — the star's class, the air, the kind of ground, and
 * each plant's own colour — and `scheme` turns them all out of the colour scheme's accent.
 */
import { plantSwatch } from "../plantSwatch";
import { STAR_COLOURS } from "../starLook";
import { starClassOf } from "../systemMapModel";
import type { PlantColours } from "./growKit";
import { clamp, hsl, hslOf, lerp, rgbOf, rng, sstep, type Rgb } from "./maths";
import { SEEN, type Seen } from "./plantColours";
import { GENUS_PLANT, type PlantKind } from "./plants";
import { landStyleOf } from "./land";

export type HeaderArtColours = "real" | "scheme";

/** A plant to stand on the ground: its genus' shape, its species' word, and its colour's name where one is known. */
export interface PlantWish {
  kind: PlantKind;
  form: string;
  colour: string;
}

export interface GrownPlant {
  kind: PlantKind;
  form: string;
  c: PlantColours;
}

export interface ArtLook {
  /** The star's light on the land, and the star itself. */
  sun: Rgb;
  star: Rgb;
  /** The bare sky overhead and at the horizon, and how thick the air is there (0..1). */
  zenith: Rgb;
  horizon: Rgb;
  air: number;
  /** The ground's two colours and the stones'. */
  rock: Rgb;
  rock2: Rgb;
  stone: Rgb;
  /** The nebula's three colours; the stars' warm and cold ones. */
  nebula: [Rgb, Rgb, Rgb];
  warm: Rgb;
  cold: Rgb;
  /** The ringed giant's belts (dark, middle, light) and its rings; the moons. */
  giant: [Rgb, Rgb, Rgb];
  ring: Rgb;
  moon: Rgb;
  plants: GrownPlant[];
}

export interface LookOf {
  colours: HeaderArtColours;
  /** `--accent-rgb`: "r, g, b". */
  accent: string;
  starType?: string | null;
  atmosphere?: string | null;
  planetClass?: string | null;
  /** The system's number (its nebula, its giant) and the body's (its ground). */
  seed: number;
  bodySeed: number;
  plants: readonly PlantWish[];
}

const hex = (s: string): Rgb => {
  const n = parseInt(s.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/**
 * "tussock/divisa:Yellow,brain-tree/aureum:" as the plants it names: genus folder, the species' own word, its colour.
 * What has no shape is left out.
 */
export function plantWishes(text: string): PlantWish[] {
  const out: PlantWish[] = [];
  for (const one of text.split(",")) {
    const [path = "", colour = ""] = one.split(":");
    const [dir = "", form = ""] = path.trim().toLowerCase().split("/");
    const kind = GENUS_PLANT[dir];
    if (kind && !out.some((p) => p.kind === kind && p.form === form)) out.push({ kind, form, colour: colour.trim() });
  }
  return out;
}

/** One species as {@link plantWishes} reads it: "tussock/divisa:Yellow". */
export const plantWish = (e: { genusDataDir: string; displayName: string }, colour: string | null | undefined): string =>
  `${e.genusDataDir}/${speciesWord(e.displayName, e.genusDataDir)}:${(colour ?? "").replace(/[^A-Za-z /-]/g, "")}`;

/**
 * The word that tells a species from its genus' others: "Tussock divisa" → "divisa", "Blatteum Bioluminescent Anemone" →
 * "blatteum". Roseum is an anemone with lights and one without: the first is "roseumbio".
 */
export function speciesWord(name: string, genusDir: string): string {
  const genus = genusDir.toLowerCase().split("-");
  const words = name.toLowerCase().split(/\s+/).filter((w) => w && w !== "bioluminescent" && w !== "tubers" && w !== "sinuous" && w !== "plant" && w !== "thargoid" && !genus.some((g) => w.startsWith(g.slice(0, 5))));
  const word = (words[0] ?? "").replace(/[^a-z]/g, "");
  return word === "roseum" && /bioluminescent/i.test(name) ? "roseumbio" : word;
}

/** The colour words in the names of the plants that have no colour variants. */
const LATIN: Readonly<Record<string, string>> = {
  luteolum: "#d9802c",
  croceum: "#d9a12c",
  puniceum: "#b8425e",
  roseum: "#d2705a",
  blatteum: "#7a6cb4",
  rubeum: "#b8382e",
  prasinum: "#4f9a52",
  gypseeum: "#6f9a52",
  aureum: "#c8a034",
  ostrinum: "#8a4a7c",
  lindigoticum: "#4c55a8",
  lividum: "#5b6f9c",
  viride: "#4c8a3e",
  albidum: "#cfc8b6",
  caeruleum: "#4a55a4",
  violaceum: "#7a4ea2",
};
const OWN: Partial<Record<PlantKind, string>> = {
  bark: "#a8633a",
  amphora: "#96722a",
  shards: "#aeb6c2",
  radicoida: "#7a6248",
  barnacle: "#5c6a50",
  coral: "#7a8458",
  spire: "#5c6e66",
  anemone: "#d2705a",
  brain: "#6f9a52",
  tubers: "#b8382e",
};
const THARGOID: ReadonlySet<PlantKind> = new Set<PlantKind>(["barnacle", "coral", "spire"]);
/** What flowers or fruits in another colour than the plant. */
const BLOOM: Partial<Record<PlantKind, string>> = {
  aleoida: "#d9a63a",
  cactoida: "#c8453a",
  tussock: "#e8e2d2",
  frutexa: "#e6dcc0",
  fungoida: "#cc4038",
  clypeus: "#c45a80",
  concha: "#d98aa0",
  recepta: "#9ab844",
  tubus: "#d99a34",
  anemone: "#ff9a34",
  bark: "#ff8a2c",
  amphora: "#d98030",
  tubers: "#ff8a34",
};
const WOOD: Partial<Record<PlantKind, string>> = {
  fungoida: "#a88a62",
  brain: "#3c4a2c",
  fumerola: "#6c625c",
  osseus: "#7a6e62",
  frutexa: "#5c4a34",
  concha: "#b8a888",
  clypeus: "#8a7a62",
};

/** The game's plants are duller and darker than their colour's name. */
function lived(c: Rgb): Rgb {
  const [h, s, l] = hslOf(c);
  return hsl(h, s * 0.64, clamp(lerp(l, 0.35, 0.55), 0.2, 0.62));
}

/** The photographs are lit already: this takes the light off again, more from the dark colours than from white. */
const unlit = (c: Rgb): Rgb => {
  const k = 0.62 + 0.3 * (Math.max(c[0], c[1], c[2]) / 255) ** 2;
  return [c[0] * k, c[1] * k, c[2] * k];
};

function realPlant(w: PlantWish, soil: Rgb): PlantColours {
  const species = `${w.kind}/${w.form}`;
  const seen: Seen = { ...SEEN[w.kind], ...SEEN[species], ...SEEN[`${species}:${w.colour.split(/[\s/]/)[0]}`] };
  const named = plantSwatch(w.colour);
  const base = named ?? LATIN[w.form] ?? OWN[w.kind] ?? "#6d8a52";
  const told = w.kind === "electricae" ? hsl(hslOf(hex(base))[0], 0.85, 0.46) : lived(hex(base));
  const [h0, s0, l0] = hslOf(told);
  const main = seen.main ? unlit(hex(seen.main)) : hsl(h0, s0, l0 * (seen.deep ?? 0.86));
  const [h, s, l] = hslOf(main);
  const own = (key: Exclude<keyof Seen, "deep">, else_: Rgb): Rgb => (seen[key] ? unlit(hex(seen[key])) : else_);
  return {
    main,
    pale: own("pale", hsl(h, s * 0.4, lerp(l, 0.86, 0.68))),
    dark: own("dark", hsl(h, s * 0.85, l * 0.42)),
    wood: own("wood", hex(WOOD[w.kind] ?? "#75624c")),
    bloom: own("bloom", hex(BLOOM[w.kind] ?? "#d9b060")),
    // What shines on a Bacterium at night is what its variant is named after.
    glow: own("glow", THARGOID.has(w.kind) ? hex("#8dff9c") : w.kind === "electricae" ? hsl(h, 0.95, 0.62) : w.kind === "bacterium" ? hex(base) : hex("#ffd07a")),
    soil,
  };
}

/** The air's own tint, by the start of the journal's AtmosphereType ("CarbonDioxideRich"). */
const AIR: [string, Rgb][] = [
  ["ammonia", hsl(34, 0.5, 0.36)],
  ["carbondioxide", hsl(22, 0.38, 0.42)],
  ["sulphurdioxide", hsl(46, 0.52, 0.4)],
  ["water", hsl(206, 0.42, 0.5)],
  ["methane", hsl(176, 0.34, 0.38)],
  ["nitrogen", hsl(292, 0.2, 0.44)],
  ["oxygen", hsl(212, 0.5, 0.5)],
  ["neon", hsl(12, 0.46, 0.42)],
  ["argon", hsl(268, 0.26, 0.42)],
  ["helium", hsl(42, 0.24, 0.46)],
  ["earthlike", hsl(210, 0.55, 0.52)],
];

/** The nebula's two hues: the pairs nebulae come in (hydrogen's red and rose, oxygen's teal, starlight on dust). */
const NEBULAE: readonly [number, number][] = [
  [262, 208],
  [214, 268],
  [326, 262],
  [14, 332],
  [190, 226],
  [286, 342],
  [28, 6],
  [204, 350],
];

function realLook(o: LookOf): ArtLook {
  const sky = rng(o.seed * 31 + 7);
  const ground = rng(o.bodySeed * 17 + 3);
  const span = (r: () => number, a: number, b: number) => a + (b - a) * r();

  const { key } = starClassOf(o.starType ?? undefined);
  const known = STAR_COLOURS[key];
  // A black hole gives no light of its own: what shows is lit by its ring's violet.
  const star = key === "H" ? hex(known.edge) : mix(hex(known.core), hex(known.edge), 0.42);
  // The light on the land keeps the star's tint, but a red dwarf's must not drown every other colour.
  const sun = mix(star, [255, 246, 232], 0.42);

  const name = (o.atmosphere ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const found = name && name !== "none" ? AIR.find(([k]) => name.startsWith(k)) : undefined;
  const hasAir = !!found || (name !== "" && name !== "none");
  const tint = found?.[1] ?? hsl(214, 0.24, 0.36);
  const horizon = mix(tint, [(tint[0] * sun[0]) / 255, (tint[1] * sun[1]) / 255, (tint[2] * sun[2]) / 255], 0.6);

  const kind = (o.planetClass ?? "").toLowerCase();
  const style = landStyleOf(o.planetClass);
  let rock: Rgb;
  let rock2: Rgb;
  if (kind.startsWith("rocky ice")) {
    const h = span(ground, 26, 46);
    rock = hsl(h, span(ground, 0.12, 0.22), 0.55);
    rock2 = hsl(h - 8, 0.2, 0.34);
  } else if (style === "icy") {
    const h = span(ground, 196, 226);
    rock = hsl(h, span(ground, 0.14, 0.3), 0.7);
    rock2 = hsl(h + 10, 0.24, 0.44);
  } else if (kind.startsWith("metal rich")) {
    const h = span(ground, 16, 38);
    rock = hsl(h, span(ground, 0.12, 0.26), 0.36);
    rock2 = hsl(h - 6, 0.2, 0.2);
  } else if (style === "metal") {
    const h = span(ground, 9, 27);
    rock = hsl(h, span(ground, 0.36, 0.58), 0.4);
    rock2 = hsl(h - 7, 0.42, 0.22);
  } else {
    const h = span(ground, 18, 34);
    rock = hsl(h, span(ground, 0.22, 0.44), 0.47);
    rock2 = hsl(h - 8, 0.32, 0.27);
  }

  // Another pair of colours for every system.
  const pair = NEBULAE[(sky() * NEBULAE.length) | 0]!;
  const h1 = pair[0] + span(sky, -8, 8);
  const h2 = pair[1] + span(sky, -8, 8);
  const belts = [30, 24, 205, 44, 190, 16][(sky() * 6) | 0]! + span(sky, -8, 8);
  return {
    sun,
    star,
    zenith: hsl(hasAir ? 222 : 226, 0.5, hasAir ? 0.05 : 0.03),
    horizon,
    air: found ? 1 : hasAir ? 0.8 : 0.34,
    rock,
    rock2,
    stone: mix(rock, rock2, 0.55),
    nebula: [hsl(h1, 0.5, 0.42), hsl(h2, 0.52, 0.42), hsl(h1 + 20, 0.4, 0.68)],
    warm: [255, 214, 170],
    cold: [186, 208, 255],
    giant: [hsl(belts - 10, 0.42, 0.36), hsl(belts, 0.46, 0.58), hsl(belts + 10, 0.4, 0.82)],
    ring: hsl(belts + 8, 0.26, 0.72),
    moon: hsl(span(sky, 20, 50), 0.1, 0.62),
    plants: o.plants.map((w) => ({ kind: w.kind, form: w.form, c: realPlant(w, mix(rock, rock2, 0.25)) })),
  };
}

function schemeLook(o: LookOf): ArtLook {
  const [h, s0] = hslOf(rgbOf(o.accent));
  const s = clamp(s0, 0.12, 1);
  // A dark amber turns olive: warm hues lean to red as they darken, the way a flame does.
  const warm = sstep(12, 26, h) * sstep(78, 55, h);
  const at = (dh: number, sm: number, l: number) => hsl(h + dh - 11 * warm * sstep(0.62, 0.16, l), clamp(s * sm, 0, 1), l);
  // Each plant a little to one side of the accent, so a line-up still tells its plants apart.
  const TURN = [-14, 12, 26, -26, 4, 36];
  return {
    sun: at(8, 0.9, 0.78),
    star: at(6, 1, 0.72),
    zenith: at(-8, 0.5, 0.032),
    horizon: at(2, 0.85, 0.3),
    air: 1,
    rock: at(-4, 0.66, 0.34),
    rock2: at(-12, 0.7, 0.17),
    stone: at(-8, 0.5, 0.24),
    nebula: [at(0, 0.9, 0.42), at(-20, 0.85, 0.38), at(10, 0.7, 0.62)],
    warm: at(4, 0.6, 0.84),
    cold: at(-10, 0.18, 0.92),
    giant: [at(-14, 0.7, 0.3), at(0, 0.7, 0.52), at(12, 0.62, 0.78)],
    ring: at(8, 0.5, 0.66),
    moon: at(4, 0.22, 0.6),
    plants: o.plants.map((w, i) => {
      const t = TURN[i % TURN.length]!;
      return {
        kind: w.kind,
        form: w.form,
        c: { main: at(t, 0.82, 0.42), pale: at(t + 8, 0.6, 0.74), dark: at(t - 8, 0.85, 0.17), wood: at(t - 12, 0.42, 0.3), bloom: at(t + 20, 1, 0.64), glow: at(14, 1, 0.76), soil: at(-5, 0.66, 0.3) },
      };
    }),
  };
}

export function artLook(o: LookOf): ArtLook {
  return o.colours === "scheme" ? schemeLook(o) : realLook(o);
}
