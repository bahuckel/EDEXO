import { describe, expect, it } from "vitest";
// @ts-expect-error a plain JS launcher module (checked by tsconfig.launcher.json); typed below
import * as cardSlots from "../src/client/launcher/cockpitCardSlots.js";
import { HUD_COCKPIT_SECTIONS } from "../src/shared/hudSections.js";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const geometry = require("../electron/hudGeometry.cjs") as { HUD_COCKPIT_SECTIONS: string[] };

type Slot = { sections: string[]; surface: string };
const { CARD_SECTIONS, CARD_SLOTS, cardsPlaced, withCardSlots } = cardSlots as {
  CARD_SECTIONS: string[];
  CARD_SLOTS: Slot[];
  cardsPlaced: (slots: { sections?: string[] }[]) => boolean;
  withCardSlots: (slots: { sections?: string[] }[]) => Slot[];
};

describe("cockpit card slots", () => {
  it("names the same four cards everywhere (HUD, Electron, launcher)", () => {
    expect([...HUD_COCKPIT_SECTIONS]).toEqual(CARD_SECTIONS);
    expect(geometry.HUD_COCKPIT_SECTIONS).toEqual(CARD_SECTIONS);
  });

  it("adds a slot per card and keeps the commander's other slots", () => {
    const mine = [{ sections: ["candidates"] }, { sections: ["datavalue"] }];
    const next = withCardSlots(mine);
    expect(next).toHaveLength(6);
    expect(next[0]!.sections).toEqual(["candidates"]);
    expect(next.slice(2).map((s) => s.sections[0])).toEqual(CARD_SECTIONS);
    expect(cardsPlaced(next)).toBe(true);
    expect(cardsPlaced(mine)).toBe(false);
  });

  it("replaces earlier card slots and never passes eight", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ sections: [`s${i}`] }));
    const once = withCardSlots([...many, { sections: ["navcard"] }]);
    expect(once).toHaveLength(8);
    expect(withCardSlots(once)).toEqual(once);
  });

  it("places each card through the panel surface the game's card is on", () => {
    expect(CARD_SLOTS.map((s) => s.surface)).toEqual(["2200x1800", "2200x1800", "1024x1534", "3072x660"]);
  });
});
