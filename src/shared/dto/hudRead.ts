/** The numbers on the game's own HUD, as one way of reading them gives them now (null: not there, or not read). */
export interface HudNumbersDTO {
  pitchDeg: number | null;
  rollDeg: number | null;
  headingDeg: number | null;
  latitude: number | null;
  longitude: number | null;
  altitudeM: number | null;
  gravityG: number | null;
  /** The distance to what is targeted, in light seconds. */
  distanceLs: number | null;
}

/**
 * GET /api/hud-read: the numbers on the game's HUD as EDEXO's DLL gives them now, beside the same from the screen
 * capture and from the game's Status.json.
 */
export interface HudReadDTO {
  /**
   * `off`: not switched on. `waiting`: no game with the DLL in it has answered. `busy`: another EDEXO on this PC has it.
   * `failed`: reading does not work here. `on`: the DLL answers.
   */
  state: "off" | "waiting" | "busy" | "failed" | "on";
  dll: HudNumbersDTO;
  screen: HudNumbersDTO;
  game: HudNumbersDTO;
  /** Pictures read in the last second, and how long reading one of them takes (milliseconds, the middle one). */
  perSecond: number;
  readMs: number | null;
}

/** What a screen marker's page gets for each picture read: the pitch as its own capture would give it. */
export interface HudPitchFrameDTO {
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number | null;
  /** Pixels a degree, of a screen `screenH` high. */
  pxPerDeg: number | null;
  screenH: number;
  /** Where the nose points, in shares of the screen's width and height. */
  centre: { fx: number; fy: number };
}
