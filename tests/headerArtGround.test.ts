/**
 * The header artwork's ground in 3D, as far as it needs no graphics card (src/client/headerArt): every species has a
 * shape of its own kind, whole and the right way out; its colours come from the place or from the scheme; and the
 * plants stand where the header is free.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GROWN_S, GROW_S, buildGround, groundView, landHeight, plantStands, plantStarts, type GroundScene } from "../src/client/headerArt/ground3d";
import { groundRoom } from "../src/client/headerArt/groundScene";
import { FORM_KEYS, grow } from "../src/client/headerArt/growth";
import { SEEN } from "../src/client/headerArt/plantColours";
import { artLook, plantWish, plantWishes, speciesWord, type LookOf } from "../src/client/headerArt/looks";
import { hslOf, rng, type Rgb } from "../src/client/headerArt/maths";
import { BYTES, FLOATS, Mesh, NO_PLANT } from "../src/client/headerArt/mesh";
import { GENUS_PLANT, type PlantKind } from "../src/client/headerArt/plants";

const SPECIES = path.join(import.meta.dirname, "..", "data", "species");
/** The colours a species comes in, by their first word, as the header reads them. */
const colourWords = (v: unknown): string[] =>
  typeof v === "string" ? [v.split(/[\s/]/)[0]!] : v && typeof v === "object" ? Object.values(v).flatMap(colourWords) : [];
/** Every species in the app's own data: its genus folder, its name and its colours. */
const ALL = readdirSync(SPECIES, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) =>
    readdirSync(path.join(SPECIES, d.name))
      .filter((f) => f.endsWith("_new.json"))
      .flatMap((f) => {
        const file = JSON.parse(readFileSync(path.join(SPECIES, d.name, f), "utf8")) as { meta?: { color_variants?: { mapping?: unknown } }; species: { displayName: string; color_rules?: { mapping?: unknown } }[] };
        return file.species.map((s) => ({ genusDataDir: d.name, displayName: s.displayName, variants: colourWords([file.meta?.color_variants?.mapping, s.color_rules?.mapping]) }));
      }),
  );

const BASE: LookOf = { colours: "real", accent: "255, 138, 31", starType: "F", atmosphere: "CarbonDioxide", planetClass: "High metal content body", seed: 11, bodySeed: 12, plants: [] };
const look = (o: Partial<LookOf> = {}) => artLook({ ...BASE, ...o });
const inRange = (c: Rgb) => c.every((v) => Number.isFinite(v) && v >= 0 && v <= 255);

describe("every species has its shape", () => {
  it("names each species by the word that tells it from its genus' others", () => {
    expect(ALL.length).toBeGreaterThan(100);
    expect(speciesWord("Tussock Divisa", "tussock")).toBe("divisa");
    expect(speciesWord("Blatteum Bioluminescent Anemone", "anemone")).toBe("blatteum");
    expect(speciesWord("Bark Mounds", "bark-mound")).toBe("");
    const names = new Map<string, string[]>();
    for (const e of ALL) {
      const key = `${e.genusDataDir}/${speciesWord(e.displayName, e.genusDataDir)}`;
      names.set(key, [...(names.get(key) ?? []), e.displayName]);
      expect(plantWishes(plantWish(e, "Yellow")), e.displayName).toEqual([{ kind: GENUS_PLANT[e.genusDataDir], form: key.split("/")[1], colour: "Yellow" }]);
    }
    // The two roseum anemones differ only in their lights, which the word keeps.
    expect(speciesWord("Roseum Anemone", "anemone")).toBe("roseum");
    expect(speciesWord("Roseum Bioluminescent Anemone", "anemone")).toBe("roseumbio");
    expect([...names.values()].filter((n) => n.length > 1)).toEqual([]);
  });

  it("has no shape for a species that does not exist", () => {
    const known = new Set(ALL.map((e) => `${GENUS_PLANT[e.genusDataDir]}/${speciesWord(e.displayName, e.genusDataDir)}`));
    expect(FORM_KEYS.filter((k) => !k.endsWith("/") && !known.has(k))).toEqual([]);
  });

  it("knows the colours of the photographs only for plants and variants that exist", () => {
    const known = new Set<string>(Object.values(GENUS_PLANT));
    for (const e of ALL) {
      const name = `${GENUS_PLANT[e.genusDataDir]}/${speciesWord(e.displayName, e.genusDataDir)}`;
      known.add(name);
      for (const v of e.variants) known.add(`${name}:${v}`);
    }
    // A photograph can show a colour the species' file does not list: "Osseus-fractus-Turquoise.jpg".
    for (const [dir, kind] of Object.entries(GENUS_PLANT)) {
      const photos = path.join(SPECIES, dir, `${dir}_photos`);
      if (existsSync(photos)) for (const f of readdirSync(photos)) known.add(`${kind}/${f.replace(/\.\w+$/, "").toLowerCase().split("-")[1]}:${f.replace(/\.\w+$/, "").split("-")[2]}`);
    }
    expect(Object.keys(SEEN).filter((k) => !known.has(k))).toEqual([]);
    for (const [key, seen] of Object.entries(SEEN))
      for (const [part, v] of Object.entries(seen)) expect(String(v), `${key} ${part}`).toMatch(part === "deep" ? /^(0\.\d+|1)$/ : /^#[0-9a-f]{6}$/);
  });

  it("wears the photograph's colour where the variant's name does not tell it, and the name's elsewhere", () => {
    const main = (path: string) => artLook({ ...BASE, plants: plantWishes(path) }).plants[0]!.c.main;
    expect(main("bacterium/nebulus:Magenta")).not.toEqual(main("bacterium/nebulus:"));
    expect(main("tussock/pennata:Green")).not.toEqual(main("tussock/pennata:Yellow"));
  });

  it("closes a ball's ends along its axis and a leaf's tip the way the leaf lies", () => {
    const white = () => ({ c: [255, 255, 255] as Rgb });
    const normal = (m: Mesh, v: number) => [...m.f.subarray(v * FLOATS + 3, v * FLOATS + 6)].map((x) => Math.round(x * 100) / 100 + 0);
    const ball = new Mesh().blob([0, 0, 0], [1, 1, 1], 8, white);
    expect(normal(ball, 0)).toEqual([0, -1, 0]);
    expect(normal(ball, ball.verts - 1)).toEqual([0, 1, 0]);
    const leaf = new Mesh().blade([[0, 0, 0], [1, 0, 0], [2, 0, 0]], (t) => 0.2 * (1 - t), white);
    expect(Math.abs(normal(leaf, leaf.verts - 1)[1]!)).toBe(1);
    expect(normal(leaf, leaf.verts - 1)).toEqual(normal(leaf, 1));
  });

  it("grows each one whole: real numbers, normals of length one, no index past the end", () => {
    const c = look({ plants: [{ kind: "tussock", form: "", colour: "" }] }).plants[0]!.c;
    const forms = new Set([...FORM_KEYS, ...Object.values(GENUS_PLANT).map((k) => `${k}/`), ...Object.values(GENUS_PLANT).map((k) => `${k}/unheard-of`)]);
    const wrong: string[] = [];
    for (const key of forms) {
      const [kind, form] = key.split("/") as [PlantKind, string];
      const m = new Mesh();
      grow(m, kind, form, c, rng(5), 1);
      const { f, b, i } = m.done();
      const n = f.length / FLOATS;
      expect(b.length / BYTES, key).toBe(n);
      expect(i.length, key).toBeGreaterThan(30);
      expect(i.length % 3, key).toBe(0);
      expect(i.reduce((a, v) => Math.max(a, v), 0), key).toBeLessThan(n);
      let top = -Infinity;
      let bad = 0;
      for (let k = 0; k < f.length; k += FLOATS) {
        const len = Math.hypot(f[k + 3]!, f[k + 4]!, f[k + 5]!);
        if (!Number.isFinite(f[k]! + f[k + 1]! + f[k + 2]!) || Math.abs(len - 1) > 0.02) bad++;
        top = Math.max(top, f[k + 1]!);
      }
      if (bad) wrong.push(`${key}: ${bad} of ${n} normals`);
      if (!(top > 0.01 && top < 2.4)) wrong.push(`${key}: ${top} high`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("whose colours it wears", () => {
  const wishes = plantWishes("tussock/divisa:Yellow,osseus/cornibus:Turquoise,brain-tree/aureum:,not-a-genus/x:Red,tussock/divisa:Red");

  it("reads each plant once and leaves out what has no shape", () => {
    expect(wishes.map((w) => w.kind)).toEqual(["tussock", "osseus", "brain"]);
    expect(plantWishes("")).toEqual([]);
  });

  it("gives each plant its own variant's colour, whatever the scheme", () => {
    const a = look({ plants: wishes });
    expect(look({ plants: wishes, accent: "60, 140, 255" })).toEqual(a);
    const [yellow, turquoise] = a.plants.map((p) => hslOf(p.c.main)[0]);
    expect(yellow!).toBeGreaterThan(35);
    expect(yellow!).toBeLessThan(65);
    expect(turquoise!).toBeGreaterThan(155);
    expect(turquoise!).toBeLessThan(195);
  });

  it("follows the star, the air and the kind of ground", () => {
    const red = look({ starType: "M" }).sun;
    const blue = look({ starType: "B" }).sun;
    expect(red[0] - red[2]).toBeGreaterThan(blue[0] - blue[2]);
    expect(look({ atmosphere: "Ammonia" }).horizon).not.toEqual(look({ atmosphere: "Methane" }).horizon);
    expect(look({ atmosphere: "None" }).air).toBeLessThan(look().air);
    expect(look({ atmosphere: null }).air).toBeLessThan(look().air);
    const ice = look({ planetClass: "Icy body" }).rock;
    const metal = look({ planetClass: "Metal rich body" }).rock;
    expect(ice[0] + ice[1] + ice[2]).toBeGreaterThan(metal[0] + metal[1] + metal[2]);
  });

  it("takes every colour from the accent in the scheme's look, and nothing from the place", () => {
    const blue = look({ colours: "scheme", accent: "60, 140, 255", plants: wishes });
    expect(look({ colours: "scheme", accent: "60, 140, 255", plants: wishes, starType: "M", atmosphere: "Ammonia", planetClass: "Icy body", seed: 5, bodySeed: 6 })).toEqual(blue);
    for (const c of [blue.sun, blue.horizon, blue.rock, blue.giant[1], ...blue.plants.map((p) => p.c.main)]) {
      expect(hslOf(c)[0]).toBeGreaterThan(175);
      expect(hslOf(c)[0]).toBeLessThan(260);
    }
  });

  it("gives real colours for any accent, any star and any body", () => {
    const walk = (v: unknown): void => {
      if (Array.isArray(v) && typeof v[0] === "number") expect(inRange(v as Rgb), JSON.stringify(v)).toBe(true);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    for (const accent of ["255, 138, 31", "128, 128, 128", "0, 0, 0", "255, 255, 255", "", "x, y"]) walk(look({ colours: "scheme", accent, plants: wishes }));
    for (const starType of ["O", "F5 V", "M", "TTS", "DA", "N", "H", "WC", "", null, "?"])
      for (const planetClass of ["Icy body", "Rocky body", "Rocky ice body", "Metal rich body", null]) walk(look({ starType, planetClass, plants: wishes }));
  });
});

describe("where the plants stand", () => {
  const scene = (o: Partial<GroundScene> = {}): GroundScene => ({
    w: 1558, h: 240, free: [1050, 1558], roof: 60, text: [], seed: 21, plantSeed: 22, style: "metal",
    look: look({ plants: plantWishes("osseus/cornibus:Turquoise,stratum/tectonicas:Green,aleoida/laminiae:Emerald") }), ...o,
  });

  it("grows them in the header's free part, below what is drawn above it, the likeliest in the middle", () => {
    const s = scene();
    const v = groundView(s.w, s.h);
    for (let plantSeed = 1; plantSeed <= 40; plantSeed++) {
      const stands = plantStands(v, { ...s, plantSeed });
      expect(stands.length).toBeGreaterThan(8);
      expect(new Set(stands.map((p) => p.plant.kind))).toEqual(new Set(["osseus", "stratum", "aleoida"]));
      for (const p of stands) {
        expect(p.x).toBeGreaterThan(s.free![0] - 60);
        expect(p.x).toBeLessThan(s.free![1]);
        expect(v.horizon + v.ground / p.d - (p.size * v.ground) / p.d, p.plant.kind).toBeGreaterThan(s.roof);
      }
      // The nearest ones are drawn last, over the ones behind them.
      expect(stands.map((p) => p.d)).toEqual(stands.map((p) => p.d).sort((a, b) => b - a));
    }
  });

  it("is the same line-up on every visit, and another for another body", () => {
    const v = groundView(1558, 240);
    expect(plantStands(v, scene())).toEqual(plantStands(v, scene()));
    expect(plantStands(v, scene({ plantSeed: 23 }))).not.toEqual(plantStands(v, scene()));
  });

  it("lets them come up one after another from the middle, all grown in time, those already there left standing", () => {
    const v = groundView(1558, 240);
    const stands = plantStands(v, scene());
    const starts = [...plantStarts(stands)];
    expect(starts.length).toBe(stands.length);
    expect(new Set(starts).size).toBe(stands.length);
    for (const t of starts) {
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t + GROW_S).toBeLessThanOrEqual(GROWN_S + 1e-6);
    }
    expect([...plantStarts(stands, stands)].every((t) => t + GROW_S < 1e-6)).toBe(true);
    const others = plantStands(v, scene({ plantSeed: 23 }));
    expect([...plantStarts(others, stands)].some((t) => t >= 0)).toBe(true);
    expect([...plantStarts([])]).toEqual([]);
  });

  it("marks every corner with its plant's number, and the land with none", () => {
    const m = buildGround(scene());
    const numbers = new Uint16Array(m.b.slice().buffer);
    const of = (vertex: number) => numbers[(vertex * BYTES + 8) / 2]!;
    const land = new Set([...m.i.subarray(0, m.landCount)].map(of));
    expect([...land]).toEqual([NO_PLANT]);
    const plants = new Set([...m.i.subarray(m.landCount)].map(of).filter((n) => n !== NO_PLANT));
    expect(plants.size).toBeGreaterThan(5);
    for (const n of plants) expect(n).toBeLessThan(m.stands.length);
  });

  it("leaves the ground bare without biology", () => {
    const bare = buildGround(scene({ look: look() }));
    expect(bare.stands).toEqual([]);
    expect(bare.landCount).toBeGreaterThan(0);
    expect([...bare.shade].every(Number.isFinite)).toBe(true);
  });

  it("keeps small ones near the horizon, off the bare text, when cards cover the whole lower edge", () => {
    const text: [number, number, number, number][] = [[0, 180, 700, 230]];
    const s = scene({ w: 960, h: 333, free: null, roof: 0, text });
    const v = groundView(s.w, s.h);
    const stands = plantStands(v, s);
    expect(stands.length).toBeGreaterThan(0);
    for (const p of stands) {
      expect(p.d).toBeGreaterThan(2);
      const foot = v.horizon + v.ground / p.d;
      expect(p.x < 700 && foot > 180 && foot - (p.size * v.ground) / p.d < 230).toBe(false);
    }
  });

  it("finds the free part and what hangs above it", () => {
    const wide = groundRoom({ w: 1558, h: 207, taken: [[20, 20, 1540, 60], [20, 180, 1340, 200]] });
    expect(wide.free![0]).toBeGreaterThanOrEqual(1300);
    expect(wide.free![1]).toBe(1558);
    expect(wide.roof).toBe(60);
    expect(groundRoom({ w: 1058, h: 265, taken: [[0, 0, 1058, 262]], text: [[5, 5, 50, 20]] })).toEqual({ free: null, roof: 0, text: [[5, 5, 50, 20]] });
  });

  it("builds real land for every kind of body and header size, the skyline the system's own", () => {
    for (const style of ["plain", "icy", "rocky", "metal"] as const)
      for (const [w, h] of [[1558, 240], [350, 590], [960, 333], [1816, 135]] as const) {
        const m = buildGround(scene({ w, h, style, free: w > 1200 ? [w * 0.7, w] : null }));
        expect(m.f.every(Number.isFinite), `${style} ${w}`).toBe(true);
        expect(m.i.reduce((a, v) => Math.max(a, v), 0)).toBeLessThan(m.f.length / FLOATS);
        expect(m.landCount).toBeLessThanOrEqual(m.i.length);
      }
    const v = groundView(1558, 240);
    const far = (s: GroundScene) => Array.from({ length: 40 }, (_, k) => landHeight(v, s)((k - 30) * 8, v.near * 30));
    expect(far(scene())).toEqual(far(scene({ plantSeed: 99 })));
    expect(far(scene({ seed: 22 }))).not.toEqual(far(scene()));
    // Plants all along it, the mountains only from `hills` on, as with a free part that begins there.
    expect(far(scene({ free: [0, 1558], hills: 1000 }))).toEqual(far(scene({ free: [1000, 1558] })));
    expect(far(scene({ free: [0, 1558] }))).not.toEqual(far(scene({ free: [1000, 1558] })));
  });
});
