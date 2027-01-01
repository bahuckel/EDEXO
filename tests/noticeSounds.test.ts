/**
 * The notice chime's sounds (src/shared/noticeSounds.ts; plan 1.4.5 §4k, owner 2026-12-05: "Current one stays as
 * "Loud Chime" … some more subtle, not longer than 1.5s").
 */
import { describe, expect, it } from "vitest";
import {
  CHIME_SOUNDS,
  chimeForNotices,
  chimeOccasionOf,
  chimeVoices,
  DEFAULT_CHIME_SOUND,
  isChimeSound,
  type ChimeSettings,
} from "../src/shared/noticeSounds.js";
import { DEFAULT_NOTIFY_PREFS, mergeNotifyPrefs } from "../src/shared/notices.js";

describe("the chime sounds", () => {
  it("each rings 1.5 s at most", () => {
    for (const s of CHIME_SOUNDS) expect(Math.max(...s.voices.map((v) => v.at + v.length)), s.key).toBeLessThanOrEqual(1.5);
  });

  it("keeps the original as the loud chime, note for note; Codex entry is the default (owner 2026-12-05)", () => {
    expect(DEFAULT_CHIME_SOUND).toBe("codex");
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
    // A setting saved before the choice existed: the default, Codex entry.
    expect(mergeNotifyPrefs({ ...DEFAULT_NOTIFY_PREFS, chimeSound: undefined as never }, {}).chimeSound).toBe("codex");
    expect(mergeNotifyPrefs(p, { chimeVolume: 140 }).chimeVolume).toBe(100);
    expect(mergeNotifyPrefs(p, { chimeVolume: 35 }).chimeVolume).toBe(35);
    expect(mergeNotifyPrefs(p, { chimeFor: { ggg: "scanner", record: "off", bogus: "loud", eddn: "klaxon" } }).chimeFor).toMatchObject({
      ggg: "scanner",
      record: "off",
      eddn: "off",
    });
    // An unknown key plays the loud one rather than nothing.
    expect(chimeVoices("klaxon")).toBe(chimeVoices("loud"));
  });
});

describe("when the chime rings (owner 2026-12-05: \"ring on custom occasions, records, GGGs, notices bar\")", () => {
  const base: ChimeSettings = { on: true, sound: "codex", volume: 80, forOccasion: {} };
  it("knows each notice's occasion by its id", () => {
    expect(chimeOccasionOf("record:largest:star:K:1:2")).toBe("record");
    expect(chimeOccasionOf("ggg:12:3")).toBe("ggg");
    expect(chimeOccasionOf("k10:12")).toBe("ggg");
    expect(chimeOccasionOf("rarestar:12:0")).toBe("rareStar");
    expect(chimeOccasionOf("rule:low-g:12:3")).toBe("rule");
    expect(chimeOccasionOf("eddn:rule:x:1")).toBe("eddn");
    expect(chimeOccasionOf("codexfirst:1:2:green")).toBe("codexFirst");
    expect(chimeOccasionOf("something-new:1")).toBe("other");
    expect(chimeOccasionOf("test:2026")).toBeNull();
  });

  it("rings for a stellar phenomenon nearby as for one in the system", () => {
    for (const id of ["nsp:12", "nspnear:12"]) {
      expect(chimeOccasionOf(id), id).toBe("nsp");
      expect(chimeForNotices([id], { ...base, forOccasion: { nsp: "scanner", other: "off" } }), id).toBe("scanner");
    }
  });

  it("rings the default sound, a sound of its own, or not at all", () => {
    expect(chimeForNotices(["ggg:1:2"], base)).toBe("codex");
    expect(chimeForNotices(["ggg:1:2"], { ...base, forOccasion: { ggg: "scanner" } })).toBe("scanner");
    expect(chimeForNotices(["poi:x"], base)).toBeNull(); // off by default
    expect(chimeForNotices(["poi:x"], { ...base, forOccasion: { poi: "default" } })).toBe("codex");
    // Several at once ring once: the first occasion in order that rings (a record before a notable body).
    expect(chimeForNotices(["notable:1:2", "record:a"], { ...base, forOccasion: { record: "loud" } })).toBe("loud");
    // The test notice always rings with the chosen sound; nothing rings with the chime off or the volume at 0.
    expect(chimeForNotices(["test:1"], base)).toBe("codex");
    expect(chimeForNotices(["record:a"], { ...base, on: false })).toBeNull();
    expect(chimeForNotices(["record:a"], { ...base, volume: 0 })).toBeNull();
  });
});
