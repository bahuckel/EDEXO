/**
 * The game's graphics beyond its own menu: how far away rocks and plants are drawn, a fuller sky, planets that sharpen
 * faster, less glare, no lens flares or star streaks, smaller high-resolution screenshots. The values live in three of
 * the game's own settings files, edited as text here so that everything else in them, comments and line ends included,
 * stays as it is:
 *
 *   - `Custom.<version>.fxcfg`, the graphics menu's Custom preset: LODDistanceScale, the draw distance (1 in the menu's
 *     Ultra). The game writes the file itself when the menu is applied and starts a new one with each version, so the
 *     value is put in again when it is gone (server/gameSettings.ts).
 *   - `Settings.xml`, which the game writes with its graphics menu too: HighResScreenCapScale, how many times the screen a
 *     high-resolution screenshot is.
 *   - `GraphicsConfigurationOverride.xml`, read once when the game starts and never written by it. It replaces single
 *     values of the game's GraphicsConfiguration.xml, by their place in it: section, quality level, name.
 */

/** Times the menu's Ultra. 12 is the most that made a difference before the game's 4.5 (plants up to about 1 km). */
export const DRAW_DISTANCES = [2, 4, 8, 12] as const;
export type DrawDistance = (typeof DRAW_DISTANCES)[number];

export const SKY_LEVELS = ["off", "more", "most"] as const;
export type SkyLevel = (typeof SKY_LEVELS)[number];

export const PLANET_LEVELS = ["off", "faster", "sharper"] as const;
export type PlanetLevel = (typeof PLANET_LEVELS)[number];

/** Times the screen, in width and in height. The game's own: 4. */
export const SHOT_SCALES = [2, 3] as const;
export type ShotScale = (typeof SHOT_SCALES)[number];

export interface GameTweaks {
  /** null: the game's own. */
  drawDistance: DrawDistance | null;
  sky: SkyLevel;
  planets: PlanetLevel;
  /** A quarter of the glow around stars and lights. */
  lessGlare: boolean;
  noFlares: boolean;
  noStreaks: boolean;
  /** null: the game's own. */
  shotScale: ShotScale | null;
}

export const NO_TWEAKS: GameTweaks = { drawDistance: null, sky: "off", planets: "off", lessGlare: false, noFlares: false, noStreaks: false, shotScale: null };

/** `v` as far as it is one of ours, the rest from `base`. */
export function readTweaks(v: unknown, base: GameTweaks = NO_TWEAKS): GameTweaks {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof GameTweaks, unknown>>;
  const one = <T>(list: readonly T[], x: unknown, or: T): T => (list.includes(x as T) ? (x as T) : or);
  return {
    drawDistance: one<DrawDistance | null>([null, ...DRAW_DISTANCES], o.drawDistance, base.drawDistance),
    sky: one(SKY_LEVELS, o.sky, base.sky),
    planets: one(PLANET_LEVELS, o.planets, base.planets),
    lessGlare: one([true, false], o.lessGlare, base.lessGlare),
    noFlares: one([true, false], o.noFlares, base.noFlares),
    noStreaks: one([true, false], o.noStreaks, base.noStreaks),
    shotScale: one<ShotScale | null>([null, ...SHOT_SCALES], o.shotScale, base.shotScale),
  };
}

/** Section / quality level / name. */
export type ValuePath = `${string}/${string}/${string}`;

/*
  Every quality level gets the values, so the choice in the game's menu does not matter. The game's own on its highest:
  4,000 stars, 30 nebulas, a sky 2,048 texels wide; planets 2,560 texels wide, painted in steps of 328.
*/
const SKY: Record<SkyLevel, Record<string, number>> = {
  off: {},
  more: { "GalaxyMap/StarInstanceCount": 12000, "GalaxyMap/NebulasCount": 64, "GalaxyBackground/TextureSize": 4096 },
  most: { "GalaxyMap/StarInstanceCount": 32000, "GalaxyMap/NebulasCount": 128, "GalaxyBackground/TextureSize": 4096 },
};
const PLANETS: Record<PlanetLevel, Record<string, number>> = {
  off: {},
  faster: { "Planets/WorkPerFrame": 512 },
  sharper: { "Planets/WorkPerFrame": 512, "Planets/TextureSize": 4096, "Planets/TexturePoolBudget": 160 },
};
/** The game's own: 0.04, on High 0.055. About half of it (0.0225) could hardly be told from it in the game. */
const GLARE = { "Bloom/GlareScale": 0.01 };
const FLARES = { "LensFlares/Enabled": "false" };
const STREAKS = { "Trails/EnableStarTrails": 0 };
/** The levels that have the value; the one named Off has none of the glare, the flares and the streaks. */
const LEVELS: Record<string, readonly string[]> = {
  GalaxyMap: ["Low", "Medium", "High"],
  GalaxyBackground: ["Low", "Medium", "High"],
  Planets: ["Low", "Medium", "High", "Ultra"],
  Bloom: ["Medium", "High", "Ultra"],
  LensFlares: ["Low", "Medium", "High"],
  Trails: ["Low", "Medium", "High"],
};
/** Where less is what was asked for. */
const LOWER = new Set(["Bloom", "Trails"]);

/**
 * What the override file should hold. `game`: the game's own GraphicsConfiguration.xml when it is at hand; what it does
 * not have (an update took it out), or has already, or better, is left out.
 */
export function overrideValues(t: Partial<GameTweaks>, game: string | null = null): Map<ValuePath, string> {
  const out = new Map<ValuePath, string>();
  const all = { ...SKY[t.sky ?? "off"], ...PLANETS[t.planets ?? "off"], ...(t.lessGlare && GLARE), ...(t.noFlares && FLARES), ...(t.noStreaks && STREAKS) };
  for (const [at, value] of Object.entries<string | number>(all)) {
    const [section, name] = at.split("/") as [string, string];
    for (const level of LEVELS[section]!) {
      const path: ValuePath = `${section}/${level}/${name}`;
      if (game) {
        const own = readOverrideValue(game, path);
        const there = typeof value === "string" ? own?.toLowerCase() === value : LOWER.has(section) ? !(Number(own) > value) : !(Number(own) < value);
        if (own == null || there) continue;
      }
      out.set(path, String(value));
    }
  }
  return out;
}

/* ---- the files' text ------------------------------------------------------------------------------------------------ */

/** An element: where it starts and ends, and where what is in it does. */
interface Span {
  start: number;
  inStart: number;
  inEnd: number;
  end: number;
}

/** The first `<tag>` directly between `from` and `to`; deeper ones and those in comments do not count. */
function child(xml: string, from: number, to: number, tag: string): Span | null {
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w.:-]+)(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/g;
  re.lastIndex = from;
  let depth = 0;
  let open: { start: number; inStart: number } | null = null;
  for (let m = re.exec(xml); m && m.index < to; m = re.exec(xml)) {
    if (!m[2]) continue; // a comment or the first line
    const end = m.index + m[0].length;
    const here = depth === 0 && m[2].toLowerCase() === tag.toLowerCase();
    if (m[1]) {
      depth--;
      if (depth < 0) return null;
      if (depth === 0 && open) return { ...open, inEnd: m.index, end };
    } else if (m[3]) {
      if (here) return { start: m.index, inStart: end, inEnd: end, end };
    } else {
      if (here) open = { start: m.index, inStart: end };
      depth++;
    }
  }
  return null;
}

function inside(xml: string, tags: readonly string[]): Span | null {
  let at: Span | null = { start: 0, inStart: 0, inEnd: xml.length, end: xml.length };
  for (const t of tags) at = at && child(xml, at.inStart, at.inEnd, t);
  return at;
}

const ROOT = "GraphicsConfig";

/**
 * Whether values can go into this text: it is empty (a whole file is made then), or has its `<GraphicsConfig>` closed.
 * Anything else is a damaged file, with something of the commander's in it.
 */
export const overrideIsSound = (xml: string): boolean => !xml.replace(/^\uFEFF|<\?[\s\S]*?\?>/g, "").trim() || !!inside(xml, [ROOT]);

/** The value at `path`, or null when the file does not have it. */
export function readOverrideValue(xml: string, path: ValuePath): string | null {
  const s = inside(xml, [ROOT, ...path.split("/")]);
  return s && xml.slice(s.inStart, s.inEnd).trim();
}

/** `xml` without this element, its line gone with it when it stood alone there. */
function without(xml: string, s: Span): string {
  let from = s.start;
  while (from > 0 && /[ \t]/.test(xml[from - 1]!)) from--;
  const after = /^[ \t]*(\r?\n|$)/.exec(xml.slice(s.end));
  if ((from === 0 || xml[from - 1] === "\n") && after) return xml.slice(0, from) + xml.slice(s.end + after[0].length);
  return xml.slice(0, s.start) + xml.slice(s.end);
}

/** The blanks before `at` on its line. */
const indentOf = (xml: string, at: number) => /[ \t]*$/.exec(xml.slice(0, at))![0];

/** The file with that one value set, or (null) taken out, with the level and the section it leaves empty. */
export function withOverrideValue(xml: string, path: ValuePath, value: string | null): string {
  const tags = path.split("/");
  const whole = inside(xml, [ROOT, ...tags]);
  if (value == null) {
    if (!whole) return xml;
    let s = without(xml, whole);
    for (let n = tags.length - 1; n > 0; n--) {
      const up = inside(s, [ROOT, ...tags.slice(0, n)]);
      if (!up || s.slice(up.inStart, up.inEnd).trim()) break;
      s = without(s, up);
    }
    return s;
  }
  if (whole && whole.inEnd > whole.inStart) return xml.slice(0, whole.inStart) + value + xml.slice(whole.inEnd);
  const nl = !xml.trim() || xml.includes("\r\n") ? "\r\n" : "\n";
  // No file yet, or nothing the game would read: a whole one.
  let s = inside(xml, [ROOT]) ? xml : `<?xml version="1.0" encoding="UTF-8" ?>${nl}<${ROOT}>${nl}</${ROOT}>${nl}`;
  // From the outside in: each element on the way that is missing is made, right before its parent's end.
  for (let n = 0; n < tags.length; n++) {
    let up = inside(s, [ROOT, ...tags.slice(0, n)])!;
    const pad = indentOf(s, up.start);
    if (up.inEnd === up.end) {
      const name = n ? tags[n - 1]! : ROOT;
      s = `${s.slice(0, up.start)}<${name}>${nl}${pad}</${name}>${s.slice(up.end)}`;
      up = inside(s, [ROOT, ...tags.slice(0, n)])!;
    }
    const next = tags[n]!;
    const last = n === tags.length - 1;
    const there = inside(s, [ROOT, ...tags.slice(0, n + 1)]);
    if (there && !last) continue;
    if (there) {
      s = without(s, there);
      up = inside(s, [ROOT, ...tags.slice(0, n)])!;
    }
    const made = last ? `<${next}>${value}</${next}>` : `<${next}>${nl}${pad}  </${next}>`;
    const alone = s[up.inEnd - indentOf(s, up.inEnd).length - 1] === "\n";
    const at = alone ? up.inEnd - indentOf(s, up.inEnd).length : up.inEnd;
    s = `${s.slice(0, at)}${alone ? "" : nl}${pad}  ${made}${nl}${alone ? "" : pad}${s.slice(at)}`;
  }
  return s;
}

const LOD = /(<LODDistanceScale>)([^<]*)(<\/LODDistanceScale>)/i;

/** As the game writes its numbers. */
export const lodText = (d: number): string => d.toFixed(6);

/** The Custom preset's draw distance as written there; null when the file has none. */
export const readLod = (fxcfg: string): string | null => LOD.exec(fxcfg)?.[2]?.trim() ?? null;

export const withLod = (fxcfg: string, value: string): string => fxcfg.replace(LOD, (_m, a: string, _v, b: string) => a + value + b);

const SHOT = /(<HighResScreenCapScale>)([^<]*)(<\/HighResScreenCapScale>)/i;

/** How many times the screen a high-resolution screenshot is, as Settings.xml has it; null when it does not say. */
export const readShotScale = (xml: string): string | null => SHOT.exec(xml)?.[2]?.trim() ?? null;

export const withShotScale = (xml: string, value: string): string => xml.replace(SHOT, (_m, a: string, _v, b: string) => a + value + b);

/** The newest version's file among these names ("Custom.4.5.fxcfg"); null when there is none. */
export function newestCustom(names: readonly string[]): string | null {
  let best: { name: string; v: number } | null = null;
  for (const name of names) {
    const m = /^Custom\.(\d+)\.(\d+)\.fxcfg$/i.exec(name);
    if (!m) continue;
    const v = Number(m[1]) * 10000 + Number(m[2]);
    if (!best || v > best.v) best = { name, v };
  }
  return best?.name ?? null;
}
