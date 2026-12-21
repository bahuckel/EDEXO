/**
 * The gas giant look predictor (src/shared/gasGiantLook.ts): built on the cloud ladder, colours from the palette
 * fitted on the owner's System map photos (gasGiantPalette.ts), the main star's tint on top.
 */
import { describe, expect, it } from "vitest";
import {
  brightestStar,
  C4X_HOT,
  C4X_HOT_K,
  GAME_CURVE,
  gameGreenLab,
  c4xAt,
  DEFAULT_GREEN_LAB,
  GAS_GIANT_C4X,
  GAS_GIANT_C4Y,
  gasGiantWindDraw,
  GAS_GIANT_LAYER_TEXTURE,
  gasGiantField,
  gasGiantStripes,
  predictGasGiantLook,
  renderGasGiantDisc,
  renderGasGiantMap,
  starOffsetGroup,
  starOffsetLab,
  switchSide,
  tintStepOf,
  WIND_SHAPE,
} from "../src/shared/gasGiantLook.js";
import { CLASS_III_SWITCH, CLASS_III_WISP } from "../src/shared/gasGiantPalette.js";
import { ladderGreen, ladderRungs, gasGiantDensity } from "../src/shared/gggLadder.js";

const C2 = "Sudarsky class II gas giant";
const C3 = "Sudarsky class III gas giant";
const C4 = "Sudarsky class IV gas giant";
const C1 = "Sudarsky class I gas giant";
const lum = ([r, g, b]: readonly [number, number, number]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe("predictGasGiantLook", () => {
  it("is null for bodies that are not giants or have no temperature", () => {
    expect(predictGasGiantLook({ planetClass: "Icy body", surfaceTempK: 100 })).toBeNull();
    expect(predictGasGiantLook({ planetClass: C3, surfaceTempK: null })).toBeNull();
  });

  it("builds the stops from the same ladder the green check uses", () => {
    const look = predictGasGiantLook({ planetClass: C3, surfaceTempK: 480, massEM: 400, radiusM: 7e7 })!;
    expect(look.nudge).toBe("none");
    expect(look.rungs).toEqual(ladderRungs("III", 480, gasGiantDensity(400, 7e7)));
    expect(look.stops).toHaveLength(7);
    expect(look.layers).toHaveLength(7);
    // the layer of each rung is the number of cracks at or below it
    for (let k = 1; k < 7; k++) expect(look.layers[k]!).toBeGreaterThanOrEqual(look.layers[k - 1]!);
  });

  it("builds an always-nudged giant's ladder from the middle of its nudge range", () => {
    const c2 = predictGasGiantLook({ planetClass: C2, surfaceTempK: 180, massEM: 300, radiusM: 7e7 })!;
    expect(c2.nudge).toBe("always");
    expect(c2.ladderTempK).toBe(265);
    expect(c2.nudgeRangeK).toEqual([250, 280]);
    const c3 = predictGasGiantLook({ planetClass: C3, surfaceTempK: 300, massEM: 300, radiusM: 7e7 })!;
    expect(c3.ladderTempK).toBe(390);
  });

  it("gives the same body the same look, other bodies another pattern", () => {
    const a = predictGasGiantLook({ planetClass: C4, surfaceTempK: 900, massEM: 2000, radiusM: 7.5e7, seed: "x 1" })!;
    const b = predictGasGiantLook({ planetClass: C4, surfaceTempK: 900, massEM: 2000, radiusM: 7.5e7, seed: "x 1" })!;
    const c = predictGasGiantLook({ planetClass: C4, surfaceTempK: 900, massEM: 2000, radiusM: 7.5e7, seed: "x 2" })!;
    expect(gasGiantStripes(a)).toEqual(gasGiantStripes(b));
    expect(gasGiantStripes(a)).not.toEqual(gasGiantStripes(c));
    expect(a.disc).toEqual(c.disc); // colours do not depend on the seed
  });

  it("tints by the main star as the System map does: B bluer than M0-M3", () => {
    const base = { planetClass: C3, surfaceTempK: 500, massEM: 500, radiusM: 7e7 };
    const blue = predictGasGiantLook({ ...base, mainStar: { starType: "B", subclass: 5 } })!;
    const red = predictGasGiantLook({ ...base, mainStar: { starType: "M", subclass: 2 } })!;
    expect(blue.disc[2] - blue.disc[0]).toBeGreaterThan(red.disc[2] - red.disc[0]);
    expect(blue.tintStep).toBe("B");
    expect(red.tintStep).toBe("M0-3");
  });

  it("keeps the colours the photos showed: class III at 370-700 K blue-violet, class II pale", () => {
    // a class III with the middle stops in the 370-700 K interval is the dark blue disc of his photos
    const c3 = predictGasGiantLook({ planetClass: C3, surfaceTempK: 420, massEM: 300, radiusM: 7e7 })!;
    expect(c3.disc[2]).toBeGreaterThan(c3.disc[0]);
    // class II (nudged to 250-280 K, five of seven stops in 270-370 K) is a pale, light disc
    const c2 = predictGasGiantLook({ planetClass: C2, surfaceTempK: 200, massEM: 300, radiusM: 7e7 })!;
    expect(lum(c2.disc)).toBeGreaterThan(lum(c3.disc));
  });

  it("stripes cover the disc top to bottom with valid colours", () => {
    const look = predictGasGiantLook({ planetClass: C3, surfaceTempK: 600, massEM: 800, radiusM: 7e7, seed: 7 })!;
    const s = gasGiantStripes(look, 32);
    expect(s).toHaveLength(32);
    expect(s[0]!.y0).toBe(0);
    expect(s[31]!.y1).toBe(1);
    for (const x of s) for (const c of x.rgb) expect(c >= 0 && c <= 255 && Number.isInteger(c)).toBe(true);
  });
});

describe("the default green of a rung on a crack", () => {
  // catalogued GGGs (Spansh numbers): Floasly TE-X d2-25 B 1 (class III, rung 4 on 700 K), Phraa Eaec ER-I c11-1 11
  // (class I, rung 4 on 115 K), Nyeajaae IT-M c9-19 3 (class I, rung 5 on 250 K)
  const greens = [
    { planetClass: C3, surfaceTempK: 610, massEM: 2053.430664, radiusM: 72844936 },
    { planetClass: C1, surfaceTempK: 77.45047760009766, massEM: 43.344685, radiusM: 47203172 },
    { planetClass: C1, surfaceTempK: 135.43409729003906, massEM: 362.59903, radiusM: 73737584 },
  ];

  it("comes out of the ladder alone, on the same rung ladderGreen finds", () => {
    for (const g of greens) {
      const look = predictGasGiantLook(g)!;
      const v = ladderGreen({ planetClass: g.planetClass, tempK: g.surfaceTempK, massEM: g.massEM, radiusM: g.radiusM })!;
      expect(look.greenStop).toBe(v.rung - 1);
    }
  });

  it("turns a disc whose green rung sits under the field green", () => {
    const look = predictGasGiantLook(greens[0]!)!; // rung 4: ED-GGG's map shot is 98 % green
    expect(look.disc[1]).toBeGreaterThan(look.disc[0] + 30);
    expect(look.disc[1]).toBeGreaterThan(look.disc[2] + 30);
    expect(DEFAULT_GREEN_LAB[1]).toBeLessThan(-40);
  });

  it("gives no green to a giant one float step off its crack, nor to an always-nudged class II", () => {
    const off = predictGasGiantLook({ ...greens[0]!, surfaceTempK: Math.fround(610) + 0.0001 })!;
    expect(off.greenStop).toBeNull();
    // Pru Thae BF-C c27-1 1: a catalogued class II GGG, but class II is always nudged (not solved)
    const c2 = predictGasGiantLook({ planetClass: C2, surfaceTempK: 217.8753204345703, massEM: 412.289856, radiusM: 74042648 })!;
    expect(c2.greenStop).toBeNull();
  });
});

describe("review 2026-12-10", () => {
  it("draws no default green from EDSM's rounded temperature; the GGG's own exact 610 K stays green", () => {
    const g = { planetClass: C3, surfaceTempK: 610, massEM: 2053.430664, radiusM: 72844936 };
    expect(predictGasGiantLook(g)!.greenStop).toBe(3);
    expect(predictGasGiantLook({ ...g, tempPrecise: false })!.greenStop).toBeNull();
  });

  it("a helium giant's green comes from its own (helium) ladder, as the GGG check reads it", () => {
    const he = "Helium gas giant";
    let checked = 0;
    for (let t = 60; t <= 1800 && checked < 3; t++) {
      const v = ladderGreen({ planetClass: he, tempK: t, massEM: 2000, radiusM: 3.4e7 });
      const look = predictGasGiantLook({ planetClass: he, surfaceTempK: t, massEM: 2000, radiusM: 3.4e7 })!;
      if (!v) continue;
      checked++;
      expect(look.greenStop === null || look.greenStop === v.rung - 1).toBe(true);
    }
  });

  it("one main star for the map, the route and the alerts: the brightest by radius² × T⁴", () => {
    const heavyDwarf = { starType: "DA", subclass: 4, radius: 8e6, surfaceTemperature: 20_000, stellarMass: 1.2, absoluteMagnitude: 11, bodyId: 0 };
    const brightK = { starType: "K", subclass: 2, radius: 5e8, surfaceTemperature: 4_800, stellarMass: 0.7, absoluteMagnitude: 6, bodyId: 1 };
    expect(brightestStar([heavyDwarf, brightK])).toBe(brightK);
    // Without radius and temperature: the lowest absolute magnitude, then the heaviest, then the lowest body id.
    expect(brightestStar([{ starType: "M", absoluteMagnitude: 9 }, { starType: "K", absoluteMagnitude: 6 }])?.starType).toBe("K");
    expect(brightestStar([{ starType: "M", stellarMass: 0.3 }, { starType: "K", stellarMass: 0.7 }])?.starType).toBe("K");
    expect(brightestStar([{ starType: "M", bodyId: 3 }, { starType: "K", bodyId: 1 }])?.starType).toBe("K");
    expect(brightestStar([{ starType: "" }])).toBeNull();
  });
});

describe("cold class I", () => {
  it("is cream at 17 K and blue at 50 K (a layer is a gradient, not one colour)", () => {
    // his photos: Eorgh Prou WJ-F b54-17 8 at 16.9 K cream; class I at 30-75 K blue-violet
    const c17 = predictGasGiantLook({ planetClass: C1, surfaceTempK: 16.878805, massEM: 24.598316, radiusM: 39793188 })!;
    const c50 = predictGasGiantLook({ planetClass: C1, surfaceTempK: 50, massEM: 300, radiusM: 6e7 })!;
    expect(c17.disc[0]).toBeGreaterThan(c17.disc[2]);
    expect(c50.disc[2]).toBeGreaterThan(c50.disc[0]);
  });
});

describe("generated pictures", () => {
  const look = predictGasGiantLook({ planetClass: C3, surfaceTempK: 600, massEM: 800, radiusM: 7e7, seed: "x" })!;

  it("draw a round, opaque disc with transparent corners, the same each time", () => {
    const n = 32;
    const a = renderGasGiantDisc(look, n);
    expect(a).toHaveLength(n * n * 4);
    expect(a[3]).toBe(0); // corner
    expect(a[((n / 2) * n + n / 2) * 4 + 3]).toBe(255); // centre
    expect(renderGasGiantDisc(look, n)).toEqual(a);
  });

  it("draw a full map for a sphere", () => {
    const m = renderGasGiantMap(look, 16, 8);
    expect(m).toHaveLength(16 * 8 * 4);
    for (let i = 3; i < m.length; i += 4) expect(m[i]).toBe(255);
  });
});

describe("tintStepOf", () => {
  it("maps star types to the tint steps", () => {
    expect(tintStepOf("K", 0)).toBe("K0");
    expect(tintStepOf("K", 3)).toBe("K1-4");
    expect(tintStepOf("K", 9)).toBe("K8-9");
    expect(tintStepOf("M", 5)).toBe("M4-9");
    expect(tintStepOf("TTS", 2)).toBe("TTS");
    expect(tintStepOf("F", 1)).toBe("F");
    expect(tintStepOf("O", 0)).toBe("B");
    expect(tintStepOf("DA", 1)).toBeNull();
    expect(tintStepOf(null, null)).toBeNull();
  });

  it("no subclass: the class's neutral step, not subclass 0 (review 2026-12-11 C1)", () => {
    expect(tintStepOf("K", null)).toBe("K1-4");
    expect(tintStepOf("K_OrangeGiant", undefined)).toBe("K1-4");
    expect(tintStepOf("M", null)).toBeNull();
    expect(tintStepOf("G", null)).toBe("G");
  });

  it("draws a helium gas giant as the ordinary class of its temperature (52 Herculis shots, 2026-12-07)", () => {
    const he = (t: number) => predictGasGiantLook({ planetClass: "Helium gas giant", surfaceTempK: t, massEM: 2000, radiusM: 3.4e7 })!;
    const as = (cls: string, t: number) => predictGasGiantLook({ planetClass: cls, surfaceTempK: t, massEM: 2000, radiusM: 3.4e7 })!;
    expect(he(666).disc).toEqual(as(C3, 666).disc);
    expect(he(1024).disc).toEqual(as("Sudarsky class IV gas giant", 1024).disc);
    expect(he(1700).disc).toEqual(as("Sudarsky class V gas giant", 1700).disc);
  });
});

describe("class III: the star-sided switch, the wisp bands, rung 3's own ramp (owner 2026-12-08, plan-1.4.6 §80)", () => {
  const at = (t: number, starType: string | null, subclass: number | null = 0) =>
    predictGasGiantLook({ planetClass: C3, surfaceTempK: t, massEM: 300, radiusM: 7e7, mainStar: starType ? { starType, subclass } : null })!;

  it("sides the switch by the main star as the fit did", () => {
    expect(switchSide("B", 9)).toBe("hot");
    expect(switchSide("A", 3)).toBe("hot");
    expect(switchSide("A", 4)).toBe("cool");
    expect(switchSide("A", null)).toBe("cool");
    expect(switchSide("K", 5)).toBe("cool");
    expect(switchSide("TTS", 0)).toBe("cool");
    expect(switchSide("DA", 2)).toBe("other");
    expect(switchSide(null, null)).toBe("other");
  });

  it("adds the switch's colour from 563 K under a cool star, from 574 K under a hot one", () => {
    // 568 K: past the switch under a K star, not yet under a B star; the rest of the look is the same body (less the
    // two stars' star-light offsets)
    const cool = at(568, "K", 5);
    const hot = at(568, "B", 0);
    const star = [0, 1, 2].map((c) => starOffsetLab("III", "K", 5)[c]! - starOffsetLab("III", "B", 0)[c]!);
    for (let c = 0; c < 3; c++) {
      const d = cool.stopsLab[3]![c]! - hot.stopsLab[3]![c]! - star[c]!;
      expect(c === 0 ? Math.abs(d) : d).toBeCloseTo(c === 0 ? Math.abs(CLASS_III_SWITCH.lab[0]) : CLASS_III_SWITCH.lab[c]!, 5);
    }
    expect(at(575, "B", 0).stopsLab[3]![2]! + star[2]!).toBeCloseTo(at(575, "K", 5).stopsLab[3]![2]!, 5);
  });

  it("lights the light half of the disc in the wisp bands only, and only there", () => {
    expect(CLASS_III_WISP.bands).toEqual([
      [582, 603],
      [681, 718],
    ]);
    expect(at(590, "K", 5).tailLab).toEqual(CLASS_III_WISP.lightTail);
    expect(at(700, "K", 5).tailLab).toEqual(CLASS_III_WISP.lightTail);
    expect(at(610, "K", 5).tailLab).toBeNull();
    expect(at(480, "K", 5).tailLab).toBeNull();
    expect(predictGasGiantLook({ planetClass: C4, surfaceTempK: 700, massEM: 300, radiusM: 7e7 })!.tailLab).toBeNull();
  });
});

describe("star light (owner 2026-12-09, plan-1.4.6 §81-§82): the tint keeps the star's brightness", () => {
  const c2 = (starType: string | null, subclass: number | null = 0) =>
    predictGasGiantLook({ planetClass: C2, surfaceTempK: 200, massEM: 300, radiusM: 7e7, mainStar: starType ? { starType, subclass } : null })!;

  it("maps star types to the offset groups as the fit did", () => {
    expect(starOffsetGroup("K")).toBe("K");
    expect(starOffsetGroup("K_OrangeGiant")).toBe("K");
    expect(starOffsetGroup("B_BlueWhiteSuperGiant")).toBe("B");
    expect(starOffsetGroup("AeBe")).toBe("AeBe");
    expect(starOffsetGroup("TTS")).toBe("TTS");
    expect(starOffsetGroup("N")).toBe("N");
    expect(starOffsetGroup("MS")).toBeNull();
    expect(starOffsetGroup("DA")).toBeNull();
    expect(starOffsetGroup(null)).toBeNull();
  });

  it("darkens a giant by a neutron star against one by a B star", () => {
    expect(lum(c2("N").disc)).toBeLessThan(lum(c2("B", 2).disc));
    expect(starOffsetLab("II", "N")[0]).toBeLessThan(starOffsetLab("II", "B")[0] - 3);
  });

  it("lights a giant by a hotter star of the same group bluer (the subclass slope)", () => {
    expect(starOffsetLab("II", "A", 0)[2]).toBeLessThan(starOffsetLab("II", "A", 9)[2]);
    expect(starOffsetLab("II", "TTS", 1)[2]).toBeLessThan(starOffsetLab("II", "TTS", 9)[2]);
    // no subclass known: the group's offset alone
    expect(starOffsetLab("II", "A", null)).toEqual(starOffsetLab("II", "A"));
  });

  it("gives a star of no group the class's mean offset, the same as no main star", () => {
    expect(starOffsetLab("II", "DA")).toEqual(starOffsetLab("II", null));
    expect(c2("H").stopsLab).toEqual(c2(null).stopsLab);
  });

  it("adds the offset to every layer stop and leaves the default green alone", () => {
    const b = c2("B", 2);
    const n = c2("N");
    const d = [0, 1, 2].map((c) => starOffsetLab("II", "N", 0)[c]! - starOffsetLab("II", "B", 2)[c]!);
    for (let k = 0; k < 7; k++) for (let c = 0; c < 3; c++) {
      // stops clamp lightness to 4-95; class II stops sit well inside it
      expect(n.stopsLab[k]![c]! - b.stopsLab[k]![c]!).toBeCloseTo(d[c]!, 5);
    }
    // Phraa Eaec ER-I c11-1 11 (class I GGG, rung 4 on 115 K) as if by a neutron star
    const green = predictGasGiantLook({ planetClass: C1, surfaceTempK: 77.45047760009766, massEM: 43.344685, radiusM: 47203172, mainStar: { starType: "N", subclass: 0 } })!;
    expect(green.greenStop).toBe(3);
    // the green stop takes no star offset (rung 4: the game's own green, drawn on the curve)
    expect(green.stopsLab[3]).toEqual(gameGreenLab(3));
  });
});

describe("where the cloud layers sit (owner 2026-12-14: \"we hit the color most of the time, but never the cloud layers\")", () => {
  // Fibonacci points over the sphere: z is sin(latitude)
  const sphere = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const z = 1 - (2 * (i + 0.5)) / n;
      const r = Math.sqrt(1 - z * z);
      return [r * Math.cos(i * 2.399963), r * Math.sin(i * 2.399963), z] as const;
    });
  const sd = (a: number[]) => {
    const m = a.reduce((t, x) => t + x, 0) / a.length;
    return Math.sqrt(a.reduce((t, x) => t + (x - m) ** 2, 0) / a.length);
  };
  const median = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]!;
  const poleOverEquator = (pc: string, t: number) =>
    median(
      Array.from({ length: 9 }, (_, s) => {
        const f = gasGiantField(predictGasGiantLook({ planetClass: pc, surfaceTempK: t, massEM: 300, radiusM: 7e7, seed: `p${s}` })!);
        const pts = sphere(4000);
        return sd(pts.filter((p) => Math.abs(p[2]) > 0.85).map((p) => f.at(...p))) / sd(pts.filter((p) => Math.abs(p[2]) < 0.3).map((p) => f.at(...p)));
      }),
    );

  it("reads the field as normal scores, so the colours per quantile stay the fitted ones", () => {
    const f = gasGiantField(predictGasGiantLook({ planetClass: C3, surfaceTempK: 480, massEM: 300, radiusM: 7e7, seed: "m" })!);
    const v = sphere(6000).map((p) => f.at(...p));
    expect(Math.abs(v.reduce((t, x) => t + x, 0) / v.length)).toBeLessThan(0.15);
    expect(sd(v)).toBeGreaterThan(0.85);
    expect(sd(v)).toBeLessThan(1.15);
  });

  it("fades a class I giant's bands towards the poles (his photos), not a class III's", () => {
    expect(poleOverEquator(C1, 120)).toBeLessThan(0.5);
    expect(poleOverEquator(C3, 480)).toBeGreaterThan(0.7);
  });

  it("lets a class IV's green rung 6 cover a good part of the disc, as ED-GGG's two class IV shots show", () => {
    // Eor Aowsy GR-W e1-1381 AB 1 (ED-GGG: 65 % of the System map disc green)
    const look = predictGasGiantLook({ planetClass: C4, surfaceTempK: 1149.9998779296875, massEM: 3749.639893, radiusM: 64789372, seed: "Eor Aowsy GR-W e1-1381 AB 1" })!;
    expect(look.greenStop).toBe(5);
    const px = renderGasGiantDisc(look, 96);
    let green = 0;
    let n = 0;
    for (let i = 0; i < 96 * 96; i++) {
      if (px[i * 4 + 3]! < 255) continue;
      n++;
      const [r, g, b] = [px[i * 4]! / 255, px[i * 4 + 1]! / 255, px[i * 4 + 2]! / 255];
      // look_measure.py's test: hue 75-165 degrees, saturation >= 0.2, value >= 0.15
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx !== g || mx === mn) continue;
      const hue = 60 * ((b - r) / (mx - mn)) + 120;
      if (hue >= 75 && hue <= 165 && (mx - mn) / mx >= 0.2 && mx >= 0.15) green++;
    }
    expect(green / n).toBeGreaterThan(0.3);
  });
});

describe("the wind's footprint (owner 2026-12-18; docs/ggg-wind-research-18122026.md)", () => {
  it("keeps a class III mottled to the class's end, as his photos at 784-799 K show", () => {
    // Screenshot 0150's body: the fifth rung has left the 700-900 K table, the bottom rung has not
    const look = predictGasGiantLook({ planetClass: C3, surfaceTempK: 794.104614, massEM: 1762.52124, radiusM: 73690312, seed: "x" })!;
    const mid = `${look.layers[2]}${look.layers[3]}${look.layers[4]}`;
    expect(`${look.layers[0]}:${mid}`).toBe("5:666");
    const tex = GAS_GIANT_LAYER_TEXTURE[`III:${look.layers[0]}:${mid}`] ?? GAS_GIANT_LAYER_TEXTURE[`III:${mid}`];
    expect(tex?.mottle).toBeGreaterThan(1);
  });

  it("gives each body its own level of turbulence: bodies of one class differ more with the draw than without", () => {
    // how rough the pattern is along four latitude circles (mean step of the field per degree of longitude)
    const rough = (pc: string, t: number, seed: string) => {
      const f = gasGiantField(predictGasGiantLook({ planetClass: pc, surfaceTempK: t, massEM: 300, radiusM: 7e7, seed })!);
      let s = 0;
      for (const lat of [-0.5, -0.2, 0.2, 0.5]) {
        const z = Math.sin(lat);
        const c = Math.cos(lat);
        let prev = f.at(c, 0, z);
        for (let i = 1; i <= 180; i++) {
          const lon = (i * Math.PI) / 180;
          const v = f.at(c * Math.cos(lon), c * Math.sin(lon), z);
          s += Math.abs(v - prev);
          prev = v;
        }
      }
      return s / 720;
    };
    const spread = (pc: string, t: number, calm: number) => {
      const old = WIND_SHAPE.calm;
      WIND_SHAPE.calm = calm;
      try {
        const v = Array.from({ length: 30 }, (_, i) => rough(pc, t, `b${i}`));
        const m = v.reduce((a, b) => a + b, 0) / v.length;
        return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) / m;
      } finally {
        WIND_SHAPE.calm = old;
      }
    };
    expect(WIND_SHAPE.calm).toBeGreaterThan(0);
    for (const [pc, t] of [
      [C1, 120],
      [C3, 480],
    ] as const)
      expect(spread(pc, t, WIND_SHAPE.calm)).toBeGreaterThan(1.5 * spread(pc, t, 0));
  });
});

describe("the game's own wind draw, c4.x (1.4.9 plan item 1; docs/ggg-wind-research-18122026.md §10.6)", () => {
  it("follows each class's measured spread: its points, the share at +1, -1 at the bottom", () => {
    for (const [cls, sp] of Object.entries(GAS_GIANT_C4X)) {
      expect(c4xAt(cls, 0)).toBe(-1);
      expect(c4xAt(cls, 0.1)).toBeCloseTo(sp.q[0], 6);
      expect(c4xAt(cls, 0.5)).toBeCloseTo(sp.q[2], 6);
      expect(c4xAt(cls, 1 - sp.top / 2)).toBe(1);
      let prev = -2;
      for (let u = 0; u <= 1; u += 0.01) {
        const v = c4xAt(cls, u);
        expect(v).toBeGreaterThanOrEqual(prev);
        expect(v).toBeLessThanOrEqual(1);
        prev = v;
      }
    }
  });

  it("is about -0.9 on every body from 650 K up, and drawn from the class's spread below", () => {
    const at = (pc: string, t: number, seed: string) => gasGiantWindDraw(predictGasGiantLook({ planetClass: pc, surfaceTempK: t, massEM: 300, radiusM: 7e7, seed })!);
    for (let i = 0; i < 20; i++) expect(at(C3, C4X_HOT_K + 50, `h${i}`).c4x).toBe(C4X_HOT);
    const v = Array.from({ length: 400 }, (_, i) => at(C1, 120, `b${i}`).c4x).sort((a, b) => a - b);
    expect(v[200]!).toBeGreaterThan(GAS_GIANT_C4X.I!.q[2] - 0.12);
    expect(v[200]!).toBeLessThan(GAS_GIANT_C4X.I!.q[2] + 0.12);
    const top = v.filter((x) => x === 1).length / v.length;
    expect(Math.abs(top - GAS_GIANT_C4X.I!.top)).toBeLessThan(0.06);
  });

  it("gives a body with a higher c4.x longer streaks (a smoother pattern along the band), as his photos show", () => {
    const pts = Array.from({ length: 40 }, (_, i) => {
      const look = predictGasGiantLook({ planetClass: C1, surfaceTempK: 120, massEM: 300, radiusM: 7e7, seed: `s${i}` })!;
      const f = gasGiantField(look);
      let step = 0;
      for (const lat of [-0.4, -0.1, 0.1, 0.4]) {
        const z = Math.sin(lat);
        const c = Math.cos(lat);
        let prev = f.at(c, 0, z);
        for (let k = 1; k <= 180; k++) {
          const lon = (k * Math.PI) / 180;
          const val = f.at(c * Math.cos(lon), c * Math.sin(lon), z);
          step += Math.abs(val - prev);
          prev = val;
        }
      }
      return [gasGiantWindDraw(look).c4x, step] as const;
    });
    const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (const [x, y] of pts) {
      sxy += (x - mx) * (y - my);
      sxx += (x - mx) ** 2;
      syy += (y - my) ** 2;
    }
    expect(sxy / Math.sqrt(sxx * syy)).toBeLessThan(-0.5);
  });
});

describe("the game's second wind number, c4.y (docs/ggg-wind-research-18122026.md §12)", () => {
  const draw = (pc: string, t: number, seed: string) =>
    gasGiantWindDraw(predictGasGiantLook({ planetClass: pc, surfaceTempK: t, massEM: 300, radiusM: 7e7, seed })!);

  it("draws each body's own part around its class's middle, with the class's spread; none from 650 K up", () => {
    for (let i = 0; i < 20; i++) expect(draw(C3, C4X_HOT_K + 50, `h${i}`).y).toBe(0);
    const v = Array.from({ length: 400 }, (_, i) => draw(C1, 120, `b${i}`).y).sort((a, b) => a - b);
    const q = GAS_GIANT_C4Y.I!;
    expect(Math.abs(v[200]!)).toBeLessThan(0.06);
    expect(Math.abs(v[40]! - q[0])).toBeLessThan(0.08);
    expect(Math.abs(v[360]! - q[4])).toBeLessThan(0.08);
  });

  it("does not follow c4.x: the two draws come from streams of their own", () => {
    const pts = Array.from({ length: 300 }, (_, i) => draw(C2, 200, `c${i}`));
    const mx = pts.reduce((a, p) => a + p.c4x, 0) / pts.length;
    const my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (const p of pts) {
      sxy += (p.c4x - mx) * (p.y - my);
      sxx += (p.c4x - mx) ** 2;
      syy += (p.y - my) ** 2;
    }
    expect(Math.abs(sxy / Math.sqrt(sxx * syy))).toBeLessThan(0.15);
  });

  it("thins the features across the band: a body with a higher own part changes faster with latitude", () => {
    expect(WIND_SHAPE.c4yAcross).toBeGreaterThan(0);
    const pts = Array.from({ length: 40 }, (_, i) => {
      const look = predictGasGiantLook({ planetClass: C1, surfaceTempK: 120, massEM: 300, radiusM: 7e7, seed: `v${i}` })!;
      const f = gasGiantField(look);
      let step = 0;
      for (const lon of [0.3, 1.4, 2.6, 3.9, 5.1]) {
        let prev = f.at(Math.cos(-0.5) * Math.cos(lon), Math.cos(-0.5) * Math.sin(lon), Math.sin(-0.5));
        for (let k = 1; k <= 200; k++) {
          const lat = -0.5 + k * 0.005;
          const val = f.at(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
          step += Math.abs(val - prev);
          prev = val;
        }
      }
      return [gasGiantWindDraw(look).y, step] as const;
    });
    const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (const [x, y] of pts) {
      sxy += (x - mx) * (y - my);
      sxx += (x - mx) ** 2;
      syy += (y - my) ** 2;
    }
    expect(sxy / Math.sqrt(sxx * syy)).toBeGreaterThan(0.3);
  });
});

describe("the two looks of a green class II (owner 2026-12-21, ggg-class2-look §9.24-§9.25)", () => {
  const II = { planetClass: "Sudarsky class II gas giant", massEM: 712.92, radiusM: 3.9e7 };
  const pinkness = (c: readonly number[]) => Math.min(c[0]! - c[1]!, c[2]! - c[1]!);

  it("a bottom-green catalogue class II is built from 270 K: green bottom layer, a pale disc", () => {
    const l = predictGasGiantLook({ ...II, surfaceTempK: 217.840744, bodyName: "Braisoo HD-Q d6-11 9" })!;
    expect(l).toMatchObject({ nudge: "always", hiddenTempK: 270, ladderTempK: 270, greenStop: 0, blend: "spline" });
    expect(l.rungs.map((r) => Math.round(r))).toEqual([270, 280, 290, 300, 310, 320, 330]);
    const f = gasGiantField(l);
    // a pale disc: no pink and no green but a trace of pink in the very lightest pixels (the "one thin streak")
    for (const z of [-2.88, 0, 1.5]) expect(pinkness(f.colour(z))).toBeLessThan(0);
    for (const z of [-2.88, 0, 1.5, 2.88]) expect(f.colour(z)[1]).toBeLessThan(f.colour(z)[0]);
    expect(l.stopsLab[0]).toEqual(gameGreenLab(0));
  });

  it("a second-layer-green one is built from 258.333344 K: pink belts in the light top of the disc, brown below the green", () => {
    const l = predictGasGiantLook({ ...II, surfaceTempK: 238.65065, bodyName: "Syrive KR-W d1-144 6" })!;
    expect(l.hiddenTempK).toBe(Math.fround(258.333344));
    expect(l.rungs[1]).toBe(270);
    expect(l).toMatchObject({ greenStop: 1, blend: "spline" });
    const f = gasGiantField(l);
    expect(pinkness(f.colour(1.8))).toBeGreaterThan(0);
    expect(pinkness(f.colour(0))).toBeLessThan(0);
    // green dots in the lightest pixels
    const top = f.colour(2.88);
    expect(top[1]).toBeGreaterThan(Math.max(top[0], top[2]));
    expect(l.stopsLab[1]).toEqual(gameGreenLab(1));
    // the stop below the green: brown (red over green over blue)
    const [r, g, b] = l.stops[0]!;
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });

  it("any other class II keeps the middle of its nudge range, and a hidden temperature outside it or on another class is ignored", () => {
    const aucoths = predictGasGiantLook({ ...II, surfaceTempK: 153.434891, bodyName: "Aucoths JA-J c11-0 ABC 5" })!;
    expect(aucoths).toMatchObject({ hiddenTempK: null, greenStop: null, blend: "kernel", ladderTempK: 265 });
    expect(predictGasGiantLook({ ...II, surfaceTempK: 200, hiddenTempK: 300 })!.hiddenTempK).toBeNull();
    expect(predictGasGiantLook({ ...II, planetClass: "Sudarsky class I gas giant", surfaceTempK: 100, bodyName: "Braisoo HD-Q d6-11 9" })!.hiddenTempK).toBeNull();
    // from a known hidden temperature, EDSM's rounded surface value does not take the green away
    const rounded = predictGasGiantLook({ ...II, surfaceTempK: 218, tempPrecise: false, hiddenTempK: 270 })!;
    expect(rounded.greenStop).toBe(0);
  });

  it("a giant green on rung 1, 2, 4 or 5 takes the game's curve; green on rung 3 or 6 keeps the kernel", () => {
    const III = { planetClass: "Sudarsky class III gas giant", massEM: 1000, radiusM: 7.5e7 };
    const r1 = predictGasGiantLook({ ...III, surfaceTempK: 700 })!; // rung 1 on 700 K (#15)
    expect(r1).toMatchObject({ greenStop: 0, blend: "spline", splineSpread: GAME_CURVE[0] });
    expect(r1.stopsLab[0]).toEqual(gameGreenLab(0));
    const r2 = predictGasGiantLook({ ...III, surfaceTempK: 670 })!; // rung 2 on 700 K (#59)
    expect(r2).toMatchObject({ greenStop: 1, blend: "spline", splineSpread: 0.65 });
    const r3 = predictGasGiantLook({ ...III, surfaceTempK: 640 })!; // rung 3 on 700 K (#12, #48)
    expect(r3).toMatchObject({ greenStop: 2, blend: "kernel", splineSpread: null });
    expect(r3.stopsLab[2]).toEqual([...DEFAULT_GREEN_LAB]);
    const r4 = predictGasGiantLook({ ...III, surfaceTempK: 610 })!; // rung 4 on 700 K (#6, #21): green all over
    expect(r4).toMatchObject({ greenStop: 3, blend: "spline", splineSpread: 0.25 });
    expect(r4.stopsLab[3]).toEqual(gameGreenLab(3));
    const r5 = predictGasGiantLook({ ...III, surfaceTempK: 580 })!; // rung 5 on 700 K (#37)
    expect(r5).toMatchObject({ greenStop: 4, blend: "spline", splineSpread: 0.65 });
    const r6 = predictGasGiantLook({ ...III, surfaceTempK: 550 })!; // rung 6 on 700 K
    expect(r6).toMatchObject({ greenStop: 5, blend: "kernel", splineSpread: null });
    // a giant with no green stop is never on the curve
    expect(predictGasGiantLook({ ...III, surfaceTempK: 655 })!).toMatchObject({ greenStop: null, blend: "kernel" });
  });
});
