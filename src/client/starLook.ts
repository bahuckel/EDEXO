/**
 * How the System map draws a star: its surface as a
 * turning picture and what surrounds it (corona, jets, dust, shells) as a second one, by class and varied per star. The
 * game's own cues: granules on sun-like stars, more and larger spots on cool and young ones, slow huge cells on giants,
 * bands on brown dwarfs, jets on neutron stars and white dwarfs, no accretion disc round a black hole, only bent light.
 */
import { clamp01, fbm, mix, noise, ridge, rng, smooth, type Rgb } from "@shared/lookNoise";
import type { StarClassKey } from "./systemMapModel";

export const STAR_COLOURS: Record<StarClassKey, { core: string; edge: string; label: string }> = {
  O: { core: "#e2e8ff", edge: "#7f9cff", label: "O" },
  B: { core: "#e8eeff", edge: "#9fb4ff", label: "B" },
  A: { core: "#ffffff", edge: "#c9d6ff", label: "A" },
  F: { core: "#fffbe8", edge: "#f3e2a0", label: "F" },
  G: { core: "#fff3b0", edge: "#f0c23c", label: "G" },
  K: { core: "#ffd9a0", edge: "#f0923a", label: "K" },
  M: { core: "#ffc27e", edge: "#e8672c", label: "M" },
  L: { core: "#ff6d80", edge: "#c21a40", label: "L" },
  T: { core: "#e27ab8", edge: "#8e2a74", label: "T" },
  Y: { core: "#a2649a", edge: "#4c2049", label: "Y" },
  TTS: { core: "#ffcf8a", edge: "#c9782e", label: "TT" },
  AeBe: { core: "#eaf0ff", edge: "#9fb4ff", label: "Ae" },
  W: { core: "#dcf2ff", edge: "#5fb4ff", label: "W" },
  C: { core: "#ff9070", edge: "#b8321e", label: "C" },
  S: { core: "#ffab80", edge: "#c2552e", label: "S" },
  D: { core: "#ffffff", edge: "#b8c8e8", label: "D" },
  N: { core: "#dcf7ff", edge: "#38bdf8", label: "N" },
  H: { core: "#0c0b14", edge: "#a78bfa", label: "BH" },
  X: { core: "#fff0b0", edge: "#e0b040", label: "?" },
};

type Surface = "hot" | "sun" | "cool" | "giant" | "carbon" | "brown" | "compact" | "none";
type Around = "corona" | "soft" | "shell" | "dust" | "jets" | "hole";

export interface StarLook {
  key: StarClassKey;
  surface: Surface;
  around: Around;
  /** The surface's bright and dark parts. */
  hi: Rgb;
  lo: Rgb;
  /** How far what surrounds it reaches, in star radii. */
  reach: number;
  /** 0 a quiet star … 1 a very active one: its spots. */
  spots: number;
  /** A giant's cells across its face: the larger the star, the fewer. */
  grain: number;
  /** Seconds for one turn on the map. */
  turnS: number;
  backwards: boolean;
  seed: number;
}

const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const scale = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
/** The dark side of a surface colour: a yellow only made darker turns olive, so warm ones lean to red. */
const deep = (hex: string): Rgb => {
  const [r, g, b] = rgb(hex);
  return r > b + 20 ? [r * 0.88, g * 0.68, b * 0.55] : scale([r, g, b], 0.78);
};

const SURFACE: Record<StarClassKey, Surface> = {
  O: "hot", B: "hot", A: "hot", F: "sun", G: "sun", K: "cool", M: "cool", L: "brown", T: "brown", Y: "brown",
  TTS: "cool", AeBe: "hot", W: "hot", C: "carbon", S: "carbon", D: "compact", N: "compact", H: "none", X: "sun",
};
const AROUND: Partial<Record<StarClassKey, Around>> = { W: "shell", TTS: "dust", AeBe: "dust", D: "jets", N: "jets", H: "hole", L: "soft", T: "soft", Y: "soft", C: "soft", S: "soft" };
const REACH: Record<Around, number> = { corona: 1.9, soft: 1.6, shell: 2.3, dust: 2.4, jets: 2.8, hole: 2.2 };

/** A class's temperatures, coolest to hottest (K), with the class just below it: a star is tinted by where it lies. */
const TEMPS: Partial<Record<StarClassKey, [number, number, StarClassKey]>> = {
  O: [30_000, 50_000, "B"], B: [10_000, 30_000, "A"], A: [7_500, 10_000, "F"], F: [6_000, 7_500, "G"], G: [5_200, 6_000, "K"],
  K: [3_700, 5_200, "M"], M: [2_000, 3_700, "L"], L: [1_300, 2_000, "T"], T: [700, 1_300, "Y"],
};
const SPOTS: Partial<Record<StarClassKey, number>> = { F: 0.15, G: 0.3, K: 0.5, M: 0.65, TTS: 1, X: 0.3 };

export function starLookOf(
  key: StarClassKey,
  giant: boolean,
  seed: number,
  facts: { tempK?: number | null; ageMy?: number | null; rotationS?: number | null; suns?: number } = {},
): StarLook {
  let hi = rgb(STAR_COLOURS[key].core);
  let lo = deep(STAR_COLOURS[key].edge);
  const span = TEMPS[key];
  if (span && facts.tempK) {
    const cool = 1 - clamp01((facts.tempK - span[0]) / (span[1] - span[0]));
    hi = mix(hi, rgb(STAR_COLOURS[span[2]].core), cool * 0.35);
    lo = mix(lo, deep(STAR_COLOURS[span[2]].edge), cool * 0.35);
  }
  const surface = giant && (SURFACE[key] === "sun" || SURFACE[key] === "cool") ? "giant" : SURFACE[key];
  const around = giant ? "soft" : (AROUND[key] ?? "corona");
  // Young stars are spotted; an old one is quiet.
  const age = facts.ageMy != null ? clamp01(1.3 - Math.log10(Math.max(1, facts.ageMy)) / 4) : 0.5;
  // Its own turn, squeezed: a neutron star's second and a giant's year both turn while you look.
  const turn = facts.rotationS ? 26 * Math.log10(Math.abs(facts.rotationS) / 1000 + 1) : 0;
  return {
    key,
    surface,
    around,
    hi,
    lo,
    reach: REACH[around],
    grain: Math.min(3.2, Math.max(1.6, 3.2 - 0.7 * Math.log10((facts.suns ?? 100) / 10))),
    spots: surface === "giant" ? 0.2 : (SPOTS[key] ?? 0) * (0.5 + age),
    turnS: Math.round(Math.min(160, Math.max(key === "N" ? 8 : 24, turn || 60 + (seed % 40)))),
    backwards: (facts.rotationS ?? 0) < 0,
    seed,
  };
}

/** The distance to the nearest of a scatter of points (one per unit cell), 0 … about 1: a star's granules. */
function cells(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  let best = 9;
  for (let i = xi - 1; i <= xi + 1; i++) {
    // Nothing in this layer (row, column) can be nearer than its own face.
    const ex = i < xi ? x - xi : i > xi ? i - x : 0;
    for (let j = yi - 1; j <= yi + 1; j++) {
      const ey = j < yi ? y - yi : j > yi ? j - y : 0;
      if (ex * ex + ey * ey >= best) continue;
      for (let k = zi - 1; k <= zi + 1; k++) {
        const ez = k < zi ? z - zi : k > zi ? k - z : 0;
        if (ex * ex + ey * ey + ez * ez >= best) continue;
        let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791) ^ seed;
        h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
        h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
        h ^= h >>> 15;
        const dx = i + (h & 1023) / 1024 - x;
        const dy = j + ((h >>> 10) & 1023) / 1024 - y;
        const dz = k + ((h >>> 20) & 1023) / 1024 - z;
        best = Math.min(best, dx * dx + dy * dy + dz * dz);
      }
    }
  }
  return Math.sqrt(best);
}

type Spot = { at: readonly [number, number, number]; r: number };

function spotsOf(look: StarLook): Spot[] {
  const r = rng(look.seed ^ 0x5b07);
  return Array.from({ length: Math.round(look.spots * 11) }, () => {
    // In two belts either side of the equator, as the sun's.
    const lat = (r() < 0.5 ? -1 : 1) * (0.12 + r() * 0.5);
    const lon = r() * 2 * Math.PI;
    const c = Math.sqrt(1 - lat * lat);
    return { at: [c * Math.cos(lon), c * Math.sin(lon), lat] as const, r: (0.05 + r() * r() * 0.13) * (0.7 + look.spots * 0.6) };
  });
}

type Point = readonly [number, number, number];
const SURFACES: Record<Exclude<Surface, "none">, (p: Point, look: StarLook) => Rgb> = {
  hot(p, { hi, lo, seed }) {
    const n = fbm(p[0] * 4, p[1] * 4, p[2] * 4, seed, 4);
    return mix(lo, hi, 0.62 + 0.5 * (n - 0.2));
  },
  sun(p, look) {
    const g = 1 - smooth(0.25, 0.75, cells(p[0] * 9, p[1] * 9, p[2] * 9, look.seed));
    const n = fbm(p[0] * 2.4, p[1] * 2.4, p[2] * 2.4, look.seed + 3, 4);
    return mix(look.lo, look.hi, 0.3 + 0.38 * g + 0.5 * n);
  },
  cool(p, look) {
    const g = 1 - smooth(0.2, 0.8, cells(p[0] * 6, p[1] * 6, p[2] * 6, look.seed));
    const n = fbm(p[0] * 2, p[1] * 2, p[2] * 2, look.seed + 3, 5);
    return mix(scale(look.lo, 0.82), look.hi, 0.12 + 0.4 * g + 0.6 * smooth(0.25, 0.75, n));
  },
  giant(p, look) {
    // A few cells the size of a planet's orbit, with dark lanes between them.
    const w = fbm(p[0] * 1.6, p[1] * 1.6, p[2] * 1.6, look.seed + 9, 3);
    const g = 1 - smooth(0.2, 0.85, cells(p[0] * look.grain + w, p[1] * look.grain + w, p[2] * look.grain, look.seed));
    const n = fbm(p[0] * 5, p[1] * 5, p[2] * 5, look.seed + 3, 4);
    return mix(scale(look.lo, 0.7), look.hi, 0.08 + 0.72 * g + 0.35 * (n - 0.3));
  },
  carbon(p, look) {
    const n = fbm(p[0] * 2.2, p[1] * 2.2, p[2] * 2.2, look.seed, 5);
    const soot = fbm(p[0] * 1.5 + 7, p[1] * 1.5, p[2] * 1.5, look.seed + 5, 4);
    return mix(mix(look.lo, look.hi, smooth(0.25, 0.8, n)), scale(look.lo, 0.42), smooth(0.5, 0.68, soot) * 0.75);
  },
  brown(p, look) {
    const warp = fbm(p[0] * 2, p[1] * 2, p[2] * 2, look.seed + 17, 4);
    const band = 0.5 + 0.5 * Math.sin(p[2] * 11 + warp * 7);
    const storm = ridge(fbm(p[0] * 3 + warp, p[1] * 3, p[2] * 5, look.seed + 23, 4));
    return mix(scale(look.lo, 0.55), look.hi, 0.12 + 0.5 * band + 0.3 * smooth(0.8, 0.98, storm));
  },
  compact(p, look) {
    const n = noise(p[0] * 5, p[1] * 5, p[2] * 5, look.seed);
    // Hotter at the poles, where its jets leave it.
    return mix(look.lo, look.hi, 0.7 + 0.2 * n + 0.3 * smooth(0.7, 0.95, Math.abs(p[2])));
  },
};

export const STAR_TEXTURE_W = 192;
export const STAR_TEXTURE_H = 96;

/** Loops of glowing gas on the limb, as path data in star radii about (0, 0): more on an active star. */
export function prominencePaths(look: StarLook): string[] {
  if (look.around !== "corona" || !(look.spots > 0)) return [];
  const rnd = rng(look.seed ^ 0x91a3);
  return Array.from({ length: Math.round(1 + look.spots * 4) }, () => {
    const a = rnd() * 2 * Math.PI;
    const half = 0.07 + rnd() * 0.12;
    const up = 1.14 + rnd() * 0.2;
    const at = (t: number, k: number) => `${(Math.cos(t) * k).toFixed(3)} ${(Math.sin(t) * k).toFixed(3)}`;
    return `M ${at(a - half, 0.99)} C ${at(a - half * 1.5, up)} ${at(a + half * 1.5, up)} ${at(a + half, 0.99)}`;
  });
}

/** The disc of dust a young star is still gathering, in star radii, lying flat: turned by {@link DUST_TILT} degrees. */
export const DUST_TILT = -16;
export function dustBands(look: StarLook): { far: string; near: string; width: number; opacity: number; colour: string }[] {
  if (look.around !== "dust") return [];
  const rnd = rng(look.seed ^ 0x77d1);
  return Array.from({ length: 6 }, (_, i) => {
    const rx = 1.3 + i * 0.17 + rnd() * 0.05;
    const width = 0.08 + rnd() * 0.08;
    const opacity = 0.3 + rnd() * 0.4;
    const half = (sweep: 0 | 1) => `M ${-rx} 0 A ${rx} ${rx * 0.27} 0 0 ${sweep} ${rx} 0`;
    return { far: half(1), near: half(0), width, opacity, colour: rnd() > 0.5 ? "#c98a54" : "#7f5a44" };
  });
}

/** A star's limb darkens less than a planet's: black by this much at these parts of its radius. */
export const STAR_LIMB: readonly (readonly [at: number, dark: number])[] = [
  [0.45, 0],
  [0.88, 0.2],
  [1, 0.42],
];

/** How far a star's jets lean, degrees. */
export const jetTilt = (look: StarLook) => (look.around === "jets" ? 24 + (look.seed % 30) : 0);

/** One turn of the star's surface as RGBA, seamless left to right; null for a black hole. */
export function renderStarSurface(look: StarLook, w = STAR_TEXTURE_W): Uint8ClampedArray | null {
  if (look.surface === "none") return null;
  const h = Math.round(w / 2);
  const out = new Uint8ClampedArray(w * h * 4);
  const paint = SURFACES[look.surface];
  const spots = spotsOf(look);
  const umbra = scale(look.lo, 0.32);
  for (let j = 0; j < h; j++) {
    const phi = (Math.PI * (j + 0.5)) / h - Math.PI / 2;
    const z = -Math.sin(phi);
    const c = Math.cos(phi);
    for (let i = 0; i < w; i++) {
      const th = (2 * Math.PI * i) / w;
      const p = [c * Math.cos(th), c * Math.sin(th), z] as const;
      let col = paint(p, look);
      for (const s of spots) {
        const d = Math.hypot(p[0] - s.at[0], p[1] - s.at[1], p[2] - s.at[2]) / s.r;
        if (d > 2) continue;
        // A dark heart, a lighter rim, and bright faculae round it.
        col = d < 1 ? mix(umbra, col, 0.55 * smooth(0.45, 0.75, d) + 0.45 * smooth(0.85, 1, d)) : mix(col, look.hi, 0.35 * smooth(2, 1.2, d));
      }
      const o = (j * w + i) * 4;
      out[o] = col[0];
      out[o + 1] = col[1];
      out[o + 2] = col[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

export const STAR_AROUND_PX = 176;

/** Colour and strength (0..1) of what surrounds the star at `rho` star radii and angle `th`. */
type Aura = (rho: number, x: number, y: number, look: StarLook) => [Rgb, number];
const streamers = (x: number, y: number, rho: number, seed: number, f: number) => fbm((x / rho) * f, (y / rho) * f, rho * 0.55, seed, 4);

const AROUNDS: Record<Around, Aura> = {
  corona(rho, x, y, look) {
    const s = streamers(x, y, rho, look.seed, look.surface === "hot" ? 3.4 : 2.1);
    const glow = Math.exp(-(rho - 1) * (look.surface === "hot" ? 3.2 : 4.2));
    return [mix(look.lo, look.hi, glow), glow * (0.35 + 1.1 * smooth(0.35, 0.75, s))];
  },
  soft(rho, x, y, look) {
    const s = streamers(x, y, rho, look.seed, 1.5);
    const glow = Math.exp(-(rho - 1) * (look.surface === "brown" ? 6.5 : 3.6));
    return [mix(scale(look.lo, 0.9), look.hi, glow * 0.5), glow * (0.55 + 0.35 * s)];
  },
  shell(rho, x, y, look) {
    // A Wolf-Rayet star blows its outside away: clumps in a ragged shell, blue inside and violet out.
    const s = fbm(x * 2.2, y * 2.2, rho, look.seed, 5);
    const at = 1.72 + 0.25 * (streamers(x, y, 1, look.seed + 5, 1.6) - 0.5);
    const shell = Math.exp(-((rho - at) ** 2) / 0.05) * smooth(0.36, 0.72, s);
    const wind = Math.exp(-(rho - 1) * 3.4) * (0.4 + 0.9 * streamers(x, y, rho, look.seed + 2, 5));
    return [mix(look.hi, [176, 120, 255], smooth(1.35, 2, rho) * 0.8), wind + shell * 0.9];
  },
  dust(rho, x, y, look) {
    const glow = Math.exp(-(rho - 1) * 4.2);
    return [mix(look.lo, look.hi, glow), glow * (0.45 + 0.6 * streamers(x, y, rho, look.seed, 2.4))];
  },
  jets(rho, x, y, look) {
    const strong = look.key === "N";
    // Two narrow cones along the vertical: the picture is tilted, and swept, by the drawing.
    const far = Math.abs(y);
    const off = Math.abs(x) / (0.1 + far * (strong ? 0.13 : 0.2));
    // A bright heart in a wider haze, its field lines wound round it.
    const wound = 0.88 + 0.12 * Math.sin(far * 16 + Math.sign(y) * (x / (0.1 + far * 0.13)) * 2.2);
    const jet = (Math.exp(-off * off * 6) + 0.45 * Math.exp(-off * off * 1.3)) * smooth(look.reach, 1.1, rho) * wound * (strong ? 1.15 : 0.7);
    const glow = Math.exp(-(rho - 1) * (strong ? 5 : 3.8)) * 0.8;
    return [mix(look.lo, look.hi, clamp01(glow + jet * 0.7)), Math.max(glow, jet)];
  },
  hole(rho, x, y, look) {
    // No disc of its own in the game: the stars behind it, bent into arcs, and the ring of light at its edge.
    const a = Math.atan2(y, x);
    const arcs = noise(Math.cos(a) * 9, Math.sin(a) * 9, rho * 16, look.seed) * noise(Math.cos(a) * 3, Math.sin(a) * 3, rho * 26, look.seed + 4);
    const ring = Math.exp(-((rho - 1.05) ** 2) / 0.0016);
    const second = Math.exp(-((rho - 1.42) ** 2) / 0.02) * 0.4;
    const light = smooth(0.4, 0.62, arcs) * smooth(1.02, 1.12, rho) * smooth(2.2, 1.3, rho);
    return [mix([196, 180, 255], [255, 244, 224], clamp01(ring + light * 0.7)), Math.max(ring, second * (0.4 + arcs), light)];
  },
};

/** What surrounds the star, a square `2 × look.reach` star radii wide, as RGBA; clear over the star itself. */
export function renderStarAround(look: StarLook, px = STAR_AROUND_PX): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px * px * 4);
  const aura = AROUNDS[look.around];
  for (let j = 0; j < px; j++)
    for (let i = 0; i < px; i++) {
      const x = (((i + 0.5) / px) * 2 - 1) * look.reach;
      const y = (((j + 0.5) / px) * 2 - 1) * look.reach;
      const rho = Math.hypot(x, y);
      if (rho < 0.96 || rho > look.reach) continue;
      const [col, a] = aura(Math.max(1, rho), x, y, look);
      const o = (j * px + i) * 4;
      out[o] = col[0];
      out[o + 1] = col[1];
      out[o + 2] = col[2];
      // Nothing left at the picture's rim, so no star sits in a square.
      out[o + 3] = 255 * clamp01(a) * smooth(look.reach, look.reach * 0.78, rho);
    }
  return out;
}
