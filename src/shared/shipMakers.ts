/**
 * Ship makers and their EDEXO interior themes (owner 2026-12-20: "custom interior color + style for each ship
 * manufacturer ... Custom branding such as "Lakon" or "ZP" logo for Zorgon Peterson, for each brand of ship. Unique."
 * First maker: Zorgon Peterson, "as I am flying a Caspian now and can review").
 *
 * The themes and emblems are EDEXO's own designs: only the maker's name is the game's; no Frontier logo or art.
 * Ships are listed only where the maker is sure (the owner's word for the Caspian); a ship not listed keeps the game's
 * own interior.
 */

export type MakerId = "zorgon";

export interface MakerTheme {
  id: MakerId;
  name: string;
  /** The short mark on the cards. */
  short: string;
  /** The game's orange is drawn as this (the parts EDEXO keeps from the game: radar arcs, shields, hull, heat). */
  hud: string;
  /** EDEXO's cards. */
  accent: string;
  ink: string;
  dim: string;
  plate: string;
}

export const MAKERS: Record<MakerId, MakerTheme> = {
  zorgon: {
    id: "zorgon",
    name: "Zorgon Peterson",
    short: "ZP",
    hud: "#38e0c8",
    accent: "#38e0c8",
    ink: "#e8fffb",
    dim: "#6fa8a0",
    plate: "rgba(4, 22, 24, 0.72)",
  },
};

/** Journal Loadout `Ship` ids (lower case) -> maker. */
export const SHIP_MAKER: Record<string, MakerId> = {
  adder: "zorgon",
  hauler: "zorgon",
  ferdelance: "zorgon",
  mamba: "zorgon",
  explorer_nx: "zorgon", // Caspian Explorer (owner 2026-12-20)
};

export function makerOfShip(ship: string | null | undefined): MakerTheme | null {
  const id = ship ? SHIP_MAKER[ship.toLowerCase()] : undefined;
  return id ? MAKERS[id] : null;
}
