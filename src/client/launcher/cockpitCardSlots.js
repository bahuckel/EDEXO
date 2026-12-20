// @ts-check
/*
  EDEXO's cockpit cards put where the game's own were (owner 2026-12-20: the game's cards hidden, EDEXO's in their
  place). One HUD slot per card, placed through the game panel the card replaces, in that panel surface's units
  (electron/hudCockpit.cjs CockpitSlot; the shares are the game cards' places on the owner's 3440x1440 dumps, the same
  ones server/hudSkin.ts INTERIOR_HIDES blanks). The commander's other slots stay (up to the eight there can be).
*/

const MAX_SLOTS = 8;
export const CARD_SECTIONS = ["navcard", "statuscard", "commscard", "infocard"];

/** @param {Record<string, unknown>} over */
const slot = (over) => ({
  sections: [],
  surface: "2200x1800",
  x: 0,
  y: 0,
  width: 0.3,
  height: 1,
  tiltMode: "turn",
  tilt: 0,
  slant: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  depth: 0,
  brightness: 1,
  opacity: 1,
  // the cards draw their own plate
  shadow: 0,
  ...over,
});

/** The four card slots. */
export const CARD_SLOTS = [
  // the nav panel's place in the lower-HUD atlas
  slot({ sections: ["navcard"], surface: "2200x1800", x: 0.31, y: 0.68, width: 0.33, height: 0.3 }),
  // fuel and status (the pips beside it are on this card too)
  slot({ sections: ["statuscard"], surface: "2200x1800", x: 0.3, y: 0.3, width: 0.24, height: 0.45 }),
  // the comms panel, whole
  slot({ sections: ["commscard"], surface: "1024x1534", x: 0.03, y: 0.06, width: 0.94, height: 0.9 }),
  // the top strip's INFO panel (its notifications show as the card's newest line)
  slot({ sections: ["infocard"], surface: "3072x660", x: 0.67, y: 0.01, width: 0.32, height: 0.95 }),
];

/**
 * The slots with the cards put in place: earlier card slots replaced, the others kept in their order (the first ones,
 * as many as leave room for the four cards).
 * @param {{ sections?: string[] }[]} slots
 * @returns {object[]}
 */
export function withCardSlots(slots) {
  const isCard = (/** @type {{ sections?: string[] }} */ s) => (s.sections ?? []).some((x) => CARD_SECTIONS.includes(x));
  const others = (slots ?? []).filter((s) => !isCard(s)).slice(0, MAX_SLOTS - CARD_SLOTS.length);
  return [...others, ...CARD_SLOTS.map((s) => ({ ...s, sections: [...s.sections] }))];
}

/** Whether every card already has a slot. @param {{ sections?: string[] }[]} slots */
export function cardsPlaced(slots) {
  const shown = new Set((slots ?? []).flatMap((s) => s.sections ?? []));
  return CARD_SECTIONS.every((c) => shown.has(c));
}
