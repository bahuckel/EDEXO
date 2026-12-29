/**
 * The colour of the game's own HUD, for what is set to "Same as the game": the app's colour scheme (appTheme.ts) and the
 * HUDs' (hud/theme.ts), and the swatches that offer it. The server reads it from EDHM's theme or the game's settings
 * (server/gameHudColour.ts gameColourNow); a page that follows it asks every few seconds, no other page asks at all.
 * The last answer is kept, so a page opens in it.
 */
import { jsonOrNull } from "./http";

const LS = "edexo.gameColour";
const EVERY_MS = 5_000;
const URL_PATH = "/api/game-colour";

const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

let known: string | null | undefined;

/** The game's colour as last heard ("#rrggbb"); null: its own orange, or not heard yet. */
export function gameColour(): string | null {
  if (known === undefined) {
    try {
      const v = localStorage.getItem(LS);
      known = isHex(v) ? v : null;
    } catch {
      known = null;
    }
  }
  return known;
}

/** Ask now. No answer leaves the last one. `url`: a page that is not on the server's own address. */
export async function askGameColour(url = URL_PATH): Promise<string | null> {
  const had = gameColour();
  const j = await fetch(url)
    .then(jsonOrNull<{ hex?: string | null }>)
    .catch(() => null);
  if (!j || j.hex === undefined) return had;
  const now = isHex(j.hex) ? j.hex : null;
  if (now === had) return had;
  known = now;
  try {
    localStorage.setItem(LS, known ?? "");
  } catch {
    /* asked again at the next start */
  }
  return known;
}

let timer: ReturnType<typeof setInterval> | undefined;
/** What the page is drawn in: a swatch may have asked, and heard of a new colour, before the page did. */
let drawn: string | null = null;

/** Keep asking while `on`, and say when the colour changed. Called on every change of the scheme: one that is on stays on. */
export function followGameColour(on: boolean, changed: () => void, url = URL_PATH): void {
  if (!on) {
    clearInterval(timer);
    timer = undefined;
    return;
  }
  if (timer !== undefined) return;
  drawn = gameColour();
  const ask = () =>
    void askGameColour(url).then((now) => {
      if (now === drawn || timer === undefined) return;
      drawn = now;
      changed();
    });
  timer = setInterval(ask, EVERY_MS);
  ask();
}
