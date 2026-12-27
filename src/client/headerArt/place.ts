/** What of the game the header's picture is of, how it looks, and where its sky stands now. */
import { landStyleOf } from "./land";
import { artLook, plantWishes, type HeaderArtColours } from "./looks";
import { seedOf } from "./maths";
import { ROTATION_S } from "./sky";

export interface ArtPlace {
  /** The system on show: its name is the skyline's seed. */
  system?: string | null;
  /** The body on show in the Body panel: its plants' line-up, its kind of land. */
  bodyKey?: string | null;
  planetClass?: string | null;
  /** The journal's AtmosphereType of that body, and the class of the star that lights it. */
  atmosphere?: string | null;
  starType?: string | null;
  /** The species the app shows for that body, likeliest first: "tussock/divisa:Yellow,…" (headerArt/looks.ts). */
  plants?: string;
}

/** One clock for the page, so a rebuilt picture carries on where the last one was. */
const STARTED = performance.now();
/** How far round the sky has turned (0..1) while it turns. */
export const turnNow = (): number => ((performance.now() - STARTED) / 1000 / ROTATION_S) % 1;

/** The place's land, plants and colours; the scheme's come from `host`, the header. */
export function placeArt({ system, bodyKey, planetClass, atmosphere, starType, plants = "" }: ArtPlace, colours: HeaderArtColours, host: Element) {
  const cs = getComputedStyle(host);
  const accent = cs.getPropertyValue("--accent-rgb").trim() || "255, 138, 31";
  const shade = cs.getPropertyValue("--shade-top-rgb").trim() || "12, 7, 4";
  const seed = seedOf(system);
  const plantSeed = seedOf(`${system ?? ""}|${bodyKey ?? ""}`);
  const wishes = plantWishes(plants);
  const look = artLook({ colours, accent, starType, atmosphere, planetClass, seed, bodySeed: plantSeed, plants: wishes });
  return {
    accent,
    shade,
    seed,
    plantSeed,
    style: landStyleOf(planetClass),
    look,
    /** The flat land has one hue: the scheme's, or the ground's own. */
    hue: colours === "scheme" ? accent : look.rock.map((v) => Math.round(v)).join(", "),
    kinds: [...new Set(wishes.map((p) => p.kind))],
  };
}
