/**
 * Every star type a prediction (owner, 2026-11-30; boxel-star-placement-23112026 §3z): the Herbig roll, the
 * mass code d giant's type, the odds of mass codes f to h, and the boxel's age window from its known systems.
 * tests/fixtures/star-types-golden.json: real systems (EDDN arrival stars with a position for e, f, g and d giants;
 * Spansh main stars for h) with what the study (docs/perf/ggg-study-23112026/forge_types_golden.py) computed for them
 * and what their star really is.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boxelFrame, systemRolls } from "../src/shared/stellarPlacement.js";
import { boxelFrameFor, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import {
  agePathOfAddress,
  E_HERBIG_FROM_MASS,
  fgStarOdds,
  giantOdds,
  herbigPicked,
  hStarOdds,
  WOLF_RAYET_FROM_MASS,
} from "../src/shared/stellarTypes.js";
import { boxelStarCheck, boxelStarSet, windowVerdictOf } from "../src/server/boxelStars.js";

type Placed = { address: string; after: number; picked: boolean; birthMass: number; path: string; real: string };
const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "star-types-golden.json"), "utf8")) as {
  e: Placed[];
  f: Placed[];
  g: Placed[];
  h: { address: string; birthMass: number; path: string; maybe: boolean; real: string }[];
  d: { address: string; birthMass: number; real: string }[];
};
const START = { e: [460, 1100], f: [1560, 2280], g: [3840, 3840] } as const;
const dead = (t: string) => t === "N" || t === "H";
const share = (odds: { key: string; share: number }[], key: string) => odds.find((o) => o.key === key)?.share ?? 0;

describe("the Herbig roll", () => {
  for (const code of ["e", "f", "g"] as const) {
    it(`reads the same roll as the study, mass code ${code}`, () => {
      for (const s of golden[code]) {
        const a = BigInt(s.address);
        expect(herbigPicked(a, s.after), s.address).toBe(s.picked);
        expect(START[code][0] + (systemRolls(a, 1)[0]! % START[code][1]), s.address).toBe(s.birthMass);
        expect(agePathOfAddress(a), s.address).toBe(s.path);
      }
    });
  }

  it("never picks a Herbig star the roll does not pick, and the picked alive ones mostly are", () => {
    for (const code of ["e", "f", "g"] as const) {
      const notPicked = golden[code].filter((s) => !s.picked);
      expect(notPicked.length).toBeGreaterThan(50);
      expect(notPicked.filter((s) => s.real === "AeBe")).toEqual([]);
      const picked = golden[code].filter((s) => s.picked && !dead(s.real) && (code !== "e" || s.birthMass >= E_HERBIG_FROM_MASS));
      expect(picked.length).toBeGreaterThan(10);
      expect(picked.filter((s) => s.real === "AeBe").length / picked.length).toBeGreaterThan(0.7);
    }
    // Mass code e: born under the line, a picked star is never a Herbig one.
    expect(golden.e.filter((s) => s.picked && s.birthMass < E_HERBIG_FROM_MASS && s.real === "AeBe")).toEqual([]);
  });

  it("is no roll where the dice's place is not known", () => {
    expect(herbigPicked(123n, -1)).toBe(false);
    expect(herbigPicked(123n, 1.5)).toBe(false);
  });
});

describe("a mass code d giant's type by its birth mass", () => {
  it("has carbon and S-type stars likeliest among the lightest, K giants from 1.51 solar masses", () => {
    expect(giantOdds(240)).toEqual({ odds: [{ key: "C", share: 0.764 }, { key: "SG", share: 0.236 }], sub: "CN" });
    expect(giantOdds(250).odds[0]).toEqual({ key: "C", share: 0.659 });
    expect(giantOdds(300)).toMatchObject({ odds: [{ key: "SG", share: 0.561 }, { key: "C", share: 0.439 }], sub: "M giant" });
    expect(giantOdds(400)).toEqual({ odds: [{ key: "SG", share: 0.999 }], sub: "K giant" });
  });

  it("matches the real giants: CN and CJ only under 254, K giants only from 380", () => {
    expect(golden.d.length).toBe(120);
    for (const s of golden.d) {
      expect(230 + (systemRolls(BigInt(s.address), 1)[0]! % 230), s.address).toBe(s.birthMass);
      if (s.real === "CN" || s.real === "CJ") expect(s.birthMass, s.address).toBeLessThan(254);
      if (s.real === "K_OrangeGiant") expect(s.birthMass, s.address).toBeGreaterThanOrEqual(380);
      const odds = giantOdds(s.birthMass).odds;
      if (s.real === "CN" || s.real === "CJ" || s.real === "S" || s.real === "MS") expect(share(odds, "C")).toBeGreaterThan(0.25);
    }
  });
});

describe("mass code h: Wolf-Rayet odds from the address", () => {
  it("reads birth mass, path and the possible Herbig rolls as the study did", () => {
    for (const s of golden.h) {
      const h = hStarOdds(BigInt(s.address), null);
      expect(h.birthMass, s.address).toBe(s.birthMass);
      expect(h.young, s.address).toBe(s.path === "young");
      // A possible Herbig pick makes Herbig one of the answers; a sure miss never does (bar a tenth of a per cent). With
      // nothing known the boxel's window kind gives the row (2026-12-04): a wide (old) boxel's Herbig stars are rarer,
      // 3.8 to 6.1 % of its "maybe" systems.
      expect(share(h.odds, "AeBe") > 0.03, s.address).toBe(s.maybe);
    }
  });

  it("gives Wolf-Rayet odds only to stars born 40.2 solar masses and more, which every real one is", () => {
    const wolves = golden.h.filter((s) => s.real.startsWith("Wolf-Rayet"));
    expect(wolves.length).toBeGreaterThan(20);
    for (const s of wolves) {
      expect(s.birthMass, s.address).toBeGreaterThanOrEqual(WOLF_RAYET_FROM_MASS);
      expect(share(hStarOdds(BigInt(s.address), null).odds, "W"), s.address).toBeGreaterThan(0.05);
    }
    for (const s of golden.h.filter((x) => x.birthMass < WOLF_RAYET_FROM_MASS)) {
      // A young one of them a Wolf-Rayet about one time in a hundred (Spansh), never the likeliest.
      expect(share(hStarOdds(BigInt(s.address), "alive").odds, "W"), s.address).toBeLessThan(0.02);
    }
  });

  it("follows the boxel's age window: alive ~52 % Wolf-Rayet, dead a black hole, a young one mostly its own", () => {
    const heavyCalmFree = golden.h.find((s) => s.birthMass >= WOLF_RAYET_FROM_MASS && s.path !== "young" && !s.maybe)!;
    const a = BigInt(heavyCalmFree.address);
    expect(hStarOdds(a, "alive").odds[0]).toEqual({ key: "W", share: 0.523 });
    expect(hStarOdds(a, "dead").odds[0]).toEqual({ key: "H", share: 0.996 });
    // An h boxel with living and dead calm stars is a dead one for its calm systems.
    expect(hStarOdds(a, "mixedDead").odds[0]).toEqual({ key: "H", share: 0.999 });
    // Only small stars known on the calm paths: a boxel that replaces its stars, T Tauri most often, no Wolf-Rayet.
    expect(hStarOdds(a, "small").odds[0]!.key).toBe("TTS");
    expect(share(hStarOdds(a, "small").odds, "W")).toBe(0);
    // Nothing known of the boxel: its window kind's row, read at its low corner (2026-12-04, plan-1.4.5 §5a; the "any"
    // row before, H 0.643 / W 0.179): this one is a wide (old) boxel's, mostly black holes.
    expect(hStarOdds(a, null).odds.slice(0, 2)).toEqual([
      { key: "H", share: 0.884 },
      { key: "W", share: 0.054 },
    ]);
    const young = golden.h.find((s) => s.birthMass >= WOLF_RAYET_FROM_MASS && s.path === "young" && !s.maybe)!;
    expect(hStarOdds(BigInt(young.address), "dead").odds[0]).toEqual({ key: "W", share: 0.612 });
    expect(hStarOdds(BigInt(young.address), "dead").sub).toBe(young.birthMass < 15360 ? "WC" : "WO");
  });

  it("with nothing known, reads the window's kind at the boxel's low corner: only the boxels from -25 ly are disc", () => {
    // plan-1.4.5 §5a (2026-12-04): the h boxels from -1,305 ly (centred -665, under the plane) are old ones, those
    // from -25 (centred 615) the disc; a boxel's centre put both in the disc.
    const heavyCalmFree = golden.h.filter((s) => s.birthMass >= WOLF_RAYET_FROM_MASS && s.path !== "young" && !s.maybe);
    const from = (y: number) => heavyCalmFree.find((s) => boxelFrame(BigInt(s.address))?.origin[1] === y);
    const disc = from(-25);
    const under = from(-1305);
    expect(disc && under).toBeTruthy();
    expect(hStarOdds(BigInt(disc!.address), null).odds[0]).toEqual({ key: "W", share: 0.514 });
    expect(hStarOdds(BigInt(under!.address), null).odds[0]).toEqual({ key: "H", share: 0.884 });
    // A known calm star still decides over the kind.
    expect(hStarOdds(BigInt(under!.address), "alive").odds[0]).toEqual({ key: "W", share: 0.523 });
  });
});

describe("mass codes f and g: odds from the address and the Herbig roll", () => {
  const calm = (code: "f" | "g", picked: boolean) =>
    golden[code].find((s) => s.path !== "young" && s.picked === picked)!;

  it("calls a picked star of a living boxel a Herbig star, an unpicked one never", () => {
    for (const code of ["f", "g"] as const) {
      const p = calm(code, true);
      const odds = fgStarOdds(code, BigInt(p.address), p.after, "alive").odds;
      expect(odds[0]!.key).toBe("AeBe");
      expect(odds[0]!.share).toBeGreaterThan(0.9);
      const n = calm(code, false);
      expect(share(fgStarOdds(code, BigInt(n.address), n.after, "alive").odds, "AeBe")).toBe(0);
      // With the roll not known, the boxel's share of Herbig stars.
      expect(share(fgStarOdds(code, BigInt(n.address), null, "alive").odds, "AeBe")).toBeGreaterThan(0.05);
    }
  });

  it("calls a star of a dead boxel a black hole, with neutron stars in f", () => {
    const f = calm("f", false);
    expect(fgStarOdds("f", BigInt(f.address), f.after, "dead").odds.slice(0, 2)).toEqual([
      { key: "H", share: 0.926 },
      { key: "N", share: 0.072 },
    ]);
    const g = calm("g", false);
    expect(fgStarOdds("g", BigInt(g.address), g.after, "dead").odds[0]).toEqual({ key: "H", share: 0.98 });
  });

  it("splits the living class by birth mass: f B, its heaviest O, g O", () => {
    const light = golden.f.find((s) => s.path !== "young" && !s.picked && s.birthMass >= 1845 && s.birthMass < 3555)!;
    const odds = fgStarOdds("f", BigInt(light.address), light.after, "alive").odds;
    expect(odds[0]!.key).toBe("B");
    expect(share(odds, "O")).toBe(0);
    const heavyG = golden.g.find((s) => s.path !== "young" && !s.picked && s.birthMass >= 4800)!;
    expect(fgStarOdds("g", BigInt(heavyG.address), heavyG.after, "alive").odds[0]!.key).toBe("O");
  });

  it("sums to the table's whole, the class and the Herbig share moved, not made", () => {
    for (const s of [...golden.f, ...golden.g].slice(0, 60)) {
      const code = golden.f.includes(s) ? "f" : "g";
      for (const verdict of ["alive", "dead", "mixedDead", "mixedAlive", null] as const) {
        const total = fgStarOdds(code, BigInt(s.address), s.after, verdict).odds.reduce((t, o) => t + o.share, 0);
        expect(total, `${s.address} ${verdict}`).toBeGreaterThan(0.95);
        expect(total, `${s.address} ${verdict}`).toBeLessThan(1.005);
      }
    }
  });
});

describe("a mass code h boxel's predicted stars (Boxels table)", () => {
  afterEach(() => setBoxelSectorSource(null));

  it("gives every number odds from its address, and the known systems' window to the calm ones", () => {
    // Wregoe's own cell holds Sol: the Bubble, nothing predicted (owner 2026-12-04, shared/bubble.ts).
    setBoxelSectorSource((s) => (s === "Wregoe" ? [39, 32, 18] : null));
    expect(boxelStarSet("Wregoe AA-A h", 40, null, new Map())).toBeNull();
    // The same name put three sectors on both ways (out of the void cross too).
    setBoxelSectorSource((s) => (s === "Wregoe" ? [42, 32, 21] : null));
    const prefix = "Wregoe AA-A h";
    const blind = boxelStarSet(prefix, 40, null, new Map())!;
    expect([...blind.stars.keys()]).toEqual(Array.from({ length: 41 }, (_, i) => i));
    const frame = boxelFrameFor(prefix)!;
    const calm: number[] = [];
    const young: number[] = [];
    for (let n = 0; n <= 40; n++) (agePathOfAddress(frame.base | (BigInt(n) << frame.shift)) === "young" ? young : calm).push(n);
    for (const n of young) expect(blind.stars.get(n)!.gone, `-${n}`).toBe(0.13);
    for (const p of blind.stars.values()) expect(p.ageSeen).toBe("none");
    // One known calm system holds a black hole: every calm one is a black hole, the young ones keep their odds.
    const dark = boxelStarSet(prefix, 40, null, new Map(), new Map([[calm[0]!, "Black Hole"]]))!;
    for (const n of calm.slice(1)) expect(dark.stars.get(n), `-${n}`).toMatchObject({ stage: "blackHole", ageSeen: "dead" });
    // A young one's own age mostly: a heavy one stays a likely Wolf-Rayet (or Herbig) in a dead boxel too.
    for (const n of young) {
      expect(dark.stars.get(n)!.ageSeen, `-${n}`).toBe("dead");
      const born = 7680 + (systemRolls(frame.base | (BigInt(n) << frame.shift), 1)[0]! % 23040);
      if (born >= WOLF_RAYET_FROM_MASS) expect(dark.stars.get(n)!.stage, `-${n}`).not.toBe("blackHole");
    }
    // His own scan counts the same as a recorded star.
    const scanned = boxelStarSet(prefix, 40, null, new Map([[calm[0]!, { starType: "WO", stellarMass: 90, temperature: 60000 }]]))!;
    expect(scanned.stars.get(calm[1]!)!.ageSeen).toBe("alive");
    // Listed too far (past the reach, 5,000 since 2026-12-01): nothing.
    expect(boxelStarSet(prefix, 1001, null, new Map())).not.toBeNull();
    expect(boxelStarSet(prefix, 5001, null, new Map())).toBeNull();
  });

  it("checks each scanned star against the odds the rest of the boxel gives it (self-check, f to h)", () => {
    setBoxelSectorSource((s) => (s === "Wregoe" ? [42, 32, 21] : null));
    const prefix = "Wregoe AA-A h";
    const frame = boxelFrameFor(prefix)!;
    const calm = Array.from({ length: 41 }, (_, i) => i).filter(
      (n) => agePathOfAddress(frame.base | (BigInt(n) << frame.shift)) !== "young",
    );
    const scan = (starType: string) => ({ starType, stellarMass: 50, temperature: 40000 });
    // A Wolf-Rayet and a black hole on the calm paths: each judged by the other, so each is called wrong.
    const check = boxelStarCheck(prefix, 40, null, new Map([[calm[0]!, scan("WO")], [calm[1]!, scan("H")]]))!;
    expect(check.checked).toBe(2);
    expect(check.misses.map((m) => [m.n, m.real])).toEqual([
      [calm[0]!, "wolfRayet"],
      [calm[1]!, "blackHole"],
    ]);
    // Two black holes: each the other's dead window, both right.
    const dark = boxelStarCheck(prefix, 40, null, new Map([[calm[0]!, scan("H")], [calm[1]!, scan("H")]]))!;
    expect(dark).toMatchObject({ checked: 2, right: 2, misses: [] });
    // Recorded main stars speak too: a known black hole makes a third calm one's dead window.
    const known = boxelStarCheck(prefix, 40, null, new Map([[calm[0]!, scan("H")]]), new Map([[calm[2]!, "Black Hole"]]))!;
    expect(known).toMatchObject({ checked: 1, right: 1 });
  });
});

describe("a boxel's age window from its known systems", () => {
  const h = golden.h.filter((s) => s.path !== "young");
  const frame = boxelFrame(BigInt(h[0]!.address))!;
  const n = (address: string) => Number(BigInt(address) >> frame.shift);
  // Systems of the same boxel, written on the first one's frame (the window only reads each number's own dice).
  const sameBoxel = (address: string) => frame.base | (BigInt(n(address)) << frame.shift);

  it("reads alive, dead, both, small stars or nothing from path A and old systems only", () => {
    const calmNumbers = golden.h
      .map((s) => n(s.address))
      .filter((k) => agePathOfAddress(frame.base | (BigInt(k) << frame.shift)) !== "young");
    const youngNumbers = golden.h
      .map((s) => n(s.address))
      .filter((k) => agePathOfAddress(frame.base | (BigInt(k) << frame.shift)) === "young");
    expect(calmNumbers.length).toBeGreaterThan(2);
    expect(youngNumbers.length).toBeGreaterThan(0);
    const [c1, c2, c3] = calmNumbers;
    expect(windowVerdictOf(frame, new Map([[c1!, "Wolf-Rayet O Star"]]))).toBe("alive");
    expect(windowVerdictOf(frame, new Map([[c1!, "B (Blue-White super giant) Star"]]))).toBe("alive");
    expect(windowVerdictOf(frame, new Map([[c1!, "Black Hole"]]))).toBe("dead");
    // Both: by the share of dead ones, 60 % and more a dead boxel.
    expect(windowVerdictOf(frame, new Map([[c1!, "H"], [c2!, "WO"]]))).toBe("mixedAlive");
    expect(windowVerdictOf(frame, new Map([[c1!, "H"], [c2!, "WO"], [c3!, "Neutron Star"]]))).toBe("mixedDead");
    // A young system's age is its own; a small star says nothing of the window.
    expect(windowVerdictOf(frame, new Map([[youngNumbers[0]!, "Black Hole"]]))).toBe("none");
    expect(windowVerdictOf(frame, new Map())).toBeNull();
    // Only other stars on the calm paths: a boxel that replaces its stars.
    expect(windowVerdictOf(frame, new Map([[c1!, "K (Yellow-Orange) Star"]]))).toBe("small");
    expect(windowVerdictOf(frame, new Map([[c1!, "TTS"], [c2!, "B_BlueWhiteSuperGiant"]]))).toBe("alive");
    expect(sameBoxel(h[0]!.address)).toBe(BigInt(h[0]!.address));
  });
});
