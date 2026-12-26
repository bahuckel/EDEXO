/**
 * The nearest place to photograph each plant that still needs a photo (the owner's build only: routes/ownerRoutes.ts).
 *
 * Spansh's body search knows the plants commanders logged, body by body, most with the spot's coordinates. One small
 * search a plant (21 of them took 2 s together, 13 to 190 KB each), on a press, held half an hour per point; Options'
 * "EDEXO-API only" turns it off, since EDEXO-API keeps no logged plants by name.
 */
import { TtlCache } from "../shared/colonize/ttlCache.js";
import type { PhotoPlace, PhotoPlant, PhotoPlantsAnswer, PhotoWanted, PlantSpot } from "../shared/photoPlants.js";
import type { SpeciesEntry } from "../shared/types.js";
import { fetchJson, spanshGate } from "./colonize/httpGate.js";
import { errorText } from "./errorText.js";
import { edexoApiFirst, otherLookupsAllowed } from "./lookupPolicy.js";
import { photosTaken } from "./photosTaken.js";
import { photoWantedFor } from "./photoWanted.js";

const BODIES_SEARCH = "https://spansh.co.uk/api/bodies/search";
const TIMEOUT_MS = 20_000;
/** Bodies asked for per plant: enough to reach one with a noted spot past a few without. */
const ASK = 8;
/** Places listed per plant. */
const LIST = 4;
/** Spots listed per body. */
const SPOTS = 5;

type Point = { x: number; y: number; z: number };
type Obj = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Known from one system only, which Spansh does not list as a logged plant (data/species/ingensradices notes). */
const ONLY_AT: Record<string, { system: string; addr: string } & Point> = {
  "Ingensradices Unicus": { system: "HIP 87621", addr: "147882789259", x: -220.34375, y: 112.125, z: 328.71875 },
};

/** The game's name, as Spansh lists it: "Brain Tree Roseum" is "Roseum Brain Tree", "Tussock pennata" "Tussock Pennata". */
export function loggedPlantName(displayName: string): string {
  const words = displayName
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return /^(Brain Tree|Sinuous Tubers) /.test(words.join(" ")) ? [words[2], words[0], words[1]].join(" ") : words.join(" ");
}

/** One plant's spots on a body. 0 / 0 is Spansh's "place not noted"; spots within a degree of one listed are the same place. */
export function spotsOf(body: Obj, name: string): PlantSpot[] {
  const out: PlantSpot[] = [];
  for (const l of Array.isArray(body.landmarks) ? (body.landmarks as Obj[]) : []) {
    const lat = num(l?.latitude);
    const lon = num(l?.longitude);
    if (str(l?.subtype) !== name || lat == null || lon == null || (lat === 0 && lon === 0)) continue;
    if (out.some((s) => Math.abs(s.lat - lat) < 1 && Math.abs(s.lon - lon) < 1)) continue;
    out.push({ lat, lon });
    if (out.length >= SPOTS) break;
  }
  return out;
}

type Wanted = { id: string; name: string; have: PhotoWanted; taken?: true };

/** The answers of every plant's search as the list shows them; pure. */
export function photoPlantsFrom(wanted: readonly Wanted[], found: ReadonlyMap<string, Obj[] | string>, from: Point): PhotoPlant[] {
  const byName = new Map(wanted.map((w) => [loggedPlantName(w.name), w.name]));
  // Every wanted plant per system, from all the searches: one trip can be good for several.
  const inSystem = new Map<string, Map<string, { name: string; body: string }>>();
  for (const hit of found.values()) {
    if (typeof hit === "string") continue;
    for (const b of hit) {
      const here = inSystem.get(str(b.system_name)) ?? new Map<string, { name: string; body: string }>();
      inSystem.set(str(b.system_name), here);
      for (const l of Array.isArray(b.landmarks) ? (b.landmarks as Obj[]) : []) {
        const name = byName.get(str(l?.subtype));
        if (name) here.set(`${name}|${str(b.name)}`, { name, body: str(b.name) });
      }
    }
  }
  const plants = wanted.map((w): PhotoPlant => {
    const only = ONLY_AT[w.name];
    if (only) {
      const place: PhotoPlace = {
        system: only.system, addr: only.addr, body: null, x: only.x, y: only.y, z: only.z,
        distanceLy: Math.hypot(only.x - from.x, only.y - from.y, only.z - from.z),
        distanceLs: null, gravityG: null, tempK: null, atmosphere: null, spots: [], also: [],
      }; // prettier-ignore
      return { ...w, places: [place] };
    }
    const hit = found.get(w.id);
    if (hit == null || typeof hit === "string") return { ...w, places: [], ...(hit ? { error: hit } : {}) };
    const places: PhotoPlace[] = [];
    for (const b of hit) {
      const [x, y, z] = [num(b.system_x), num(b.system_y), num(b.system_z)];
      if (x == null || y == null || z == null || !str(b.system_name)) continue;
      const body = str(b.name);
      // The other plants of this very body first; one named twice (two bodies) keeps the nearer mention.
      const others = [...(inSystem.get(str(b.system_name))?.values() ?? [])]
        .filter((o) => o.name !== w.name)
        .sort((p, q) => Number(q.body === body) - Number(p.body === body));
      const seen = new Set<string>();
      places.push({
        system: str(b.system_name),
        addr: str(b.system_id64) || (num(b.system_id64) != null ? String(b.system_id64) : null),
        body,
        x,
        y,
        z,
        distanceLy: Math.hypot(x - from.x, y - from.y, z - from.z),
        distanceLs: num(b.distance_to_arrival),
        gravityG: num(b.gravity),
        tempK: num(b.surface_temperature),
        atmosphere: str(b.atmosphere) || null,
        spots: spotsOf(b, loggedPlantName(w.name)),
        also: others.filter((o) => !seen.has(o.name) && seen.add(o.name)),
      });
    }
    places.sort((p, q) => p.distanceLy - q.distanceLy);
    const best = places.findIndex((p) => p.spots.length > 0);
    if (best > 0) places.unshift(...places.splice(best, 1));
    return { ...w, places: places.slice(0, LIST) };
  });
  const near = (p: PhotoPlant) => p.places[0]?.distanceLy ?? Infinity;
  return plants.sort((p, q) => near(p) - near(q) || p.name.localeCompare(q.name));
}

const cache = new TtlCache<string, Obj[]>({ max: 200, ttlMs: 30 * 60 * 1000 });

async function askSpansh(name: string, from: Point): Promise<Obj[]> {
  const key = `${name}|${Math.round(from.x)},${Math.round(from.y)},${Math.round(from.z)}`;
  const held = cache.get(key);
  if (held) return held;
  const j = (await fetchJson(spanshGate, BODIES_SEARCH, {
    timeoutMs: TIMEOUT_MS,
    body: {
      filters: { landmarks: [{ subtype: [name] }], is_landable: { value: true } },
      sort: [{ distance: { direction: "asc" } }],
      size: ASK,
      page: 0,
      reference_coords: from,
    },
  })) as Obj | null;
  if (!j || !Array.isArray(j.results)) throw new Error("Spansh gave no list");
  const out = (j.results as unknown[]).filter((b): b is Obj => !!b && typeof b === "object");
  cache.set(key, out);
  return out;
}

export async function findPhotoPlants(
  species: readonly SpeciesEntry[],
  root: string,
  from: Point,
  ask: (name: string, from: Point) => Promise<Obj[]> = askSpansh,
): Promise<PhotoPlantsAnswer> {
  if (edexoApiFirst("systems") && !otherLookupsAllowed("systems"))
    throw new Error("Look-ups are set to EDEXO-API only, which keeps no logged plants (Options → Online data).");
  const taken = photosTaken();
  const wanted = species.flatMap((e): Wanted[] => {
    const have = photoWantedFor(e, root);
    return have ? [{ id: e.id, name: e.displayName, have, ...(taken.has(e.id) ? { taken: true as const } : {}) }] : [];
  });
  const found = new Map<string, Obj[] | string>();
  await Promise.all(
    wanted
      .filter((w) => !ONLY_AT[w.name])
      .map(async (w) => {
        // One plant's failed search leaves the others standing.
        found.set(w.id, await ask(loggedPlantName(w.name), from).catch((e: unknown) => errorText(e)));
      }),
  );
  return { ok: true, from: { x: from.x, y: from.y, z: from.z }, plants: photoPlantsFrom(wanted, found, from) };
}
