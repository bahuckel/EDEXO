/**
 * The notice chime's sounds (src/shared/noticeSounds.ts; plan 1.4.5 §4k, owner 2026-12-05: "Current one stays as
 * "Loud Chime" … some more subtle, not longer than 1.5s").
 */
import { describe, expect, it } from "vitest";
import { CHIME_SOUNDS, chimeLength, chimeVoices, DEFAULT_CHIME_SOUND, isChimeSound } from "../src/shared/noticeSounds.js";
import { DEFAULT_NOTIFY_PREFS, mergeNotifyPrefs } from "../src/shared/notices.js";

describe("the chime sounds", () => {
  it("each rings 1.5 s at most", () => {
    for (const s of CHIME_SOUNDS) expect(chimeLength(s.key), s.key).toBeLessThanOrEqual(1.5);
  });

  it("keeps the original as the loud chime, the default, note for note", () => {
    expect(DEFAULT_CHIME_SOUND).toBe("loud");
    expect(CHIME_SOUNDS[0]!.label).toBe("Loud chime");
    expect(chimeVoices("loud").map((v) => [v.wave, v.hz, v.at, v.length, v.gain])).toEqual([
      ["triangle", 1047, 0, 0.7, 0.16],
      ["triangle", 1319, 0.13, 0.7, 0.16],
      ["triangle", 1568, 0.26, 0.7, 0.16],
    ]);
  });

  it("the others are quieter than the loud one", () => {
    const peak = (k: string) => chimeVoices(k).reduce((a, v) => a + v.gain, 0);
    for (const s of CHIME_SOUNDS.filter((x) => x.key !== "loud")) expect(peak(s.key), s.key).toBeLessThan(peak("loud") / 2);
  });

  it("is a saved setting: a known key kept, anything else ignored", () => {
    expect(isChimeSound("scanner")).toBe(true);
    expect(isChimeSound("klaxon")).toBe(false);
    const p = mergeNotifyPrefs(DEFAULT_NOTIFY_PREFS, { chimeSound: "comms" });
    expect(p.chimeSound).toBe("comms");
    expect(mergeNotifyPrefs(p, { chimeSound: "klaxon" }).chimeSound).toBe("comms");
    // A setting saved before the choice existed: the loud one.
    expect(mergeNotifyPrefs({ ...DEFAULT_NOTIFY_PREFS, chimeSound: undefined as never }, {}).chimeSound).toBe("loud");
    // An unknown key plays the loud one rather than nothing.
    expect(chimeVoices("klaxon")).toBe(chimeVoices("loud"));
  });
});
