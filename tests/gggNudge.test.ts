/**
 * The nudge by eye (owner, 2026-10-08; shared/gggNudge.ts): which gas giants' layers show whether they were nudged.
 */
import { describe, expect, it } from "vitest";
import { bandsText, nudgeLook, photoReason, REFERENCES_PER_CLASS } from "../src/shared/gggNudge.js";

const C2 = "Sudarsky class II gas giant";
const C3 = "Sudarsky class III gas giant";
// 300 Earth masses, 70,000 km: about 1,250 kg/m³, dense enough for the ceiling.
const giant = { massEM: 300, radiusM: 7e7 };

describe("which gas giants show the nudge", () => {
  it("a cold class II: three cold-band layers if not nudged, none if nudged — always worth a photo", () => {
    const look = nudgeLook({ planetClass: C2, tempK: 160.123, ...giant })!;
    expect(look.nudge).toBe("always");
    expect(bandsText(look.cls, look.bandsShown)).toBe("3× 114–210 K, 3× 210–270 K, 1× 270–370 K");
    // Nudged (bottom moved to 250–280 K): no layer below 210 K.
    for (const p of look.bandsNudged) expect(p.bands.every((b) => b >= 2)).toBe(true);
    expect(look.changedMin).toBeGreaterThanOrEqual(3);
    expect(photoReason(look, 0)).toBe("always");
  });

  it("a cold class III: its 270–370 K layers go if nudged", () => {
    const look = nudgeLook({ planetClass: C3, tempK: 266.14, ...giant })!;
    expect(bandsText(look.cls, look.bandsShown)).toBe("1× 210–270 K, 3× 270–370 K, 3× 370–700 K");
    expect(look.changedMin).toBe(4);
    expect(photoReason(look, 0)).toBe("always");
  });

  it("a maybe-range giant whose layers can change, and references until there are enough of the class", () => {
    const maybe = nudgeLook({
      planetClass: "Gas giant with ammonia based life",
      tempK: 107.55,
      massEM: 300,
      radiusM: 6.2e7,
    })!;
    expect(maybe.nudge).toBe("maybe");
    expect(maybe.changedMax).toBeGreaterThanOrEqual(2);
    expect(photoReason(maybe, 0)).toBe("maybe");
    const ref = nudgeLook({ planetClass: C3, tempK: 532.27, ...giant })!;
    expect(ref.nudge).toBe("none");
    expect(photoReason(ref, REFERENCES_PER_CLASS - 1)).toBe("reference");
    expect(photoReason(ref, REFERENCES_PER_CLASS)).toBeNull();
    // Not a giant, or no mass: nothing to say.
    expect(nudgeLook({ planetClass: "Icy body", tempK: 100, ...giant })).toBeNull();
    expect(nudgeLook({ planetClass: C2, tempK: 160, massEM: null, radiusM: null })).toBeNull();
  });
});
