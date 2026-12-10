/**
 * A looked-up system from EDEXO-API (owner 2026-12-10: EDEXO-API first, Spansh as its backup; lookupPolicy.ts):
 * /v1/system/<id64> in the shape of a Spansh dump, so fetchRemoteSystem's one reader (spanshDumpToExplorationRecords,
 * remoteBioFromDump) makes the record for both.
 *
 * What EDEXO-API keeps per body (its lookup file): type, landable, gravity (g), temperature, pressure (atm),
 * atmosphere and volcanism in Spansh's words, terraforming, mass (Earth masses; stars solar), radius (km), ring count,
 * biological / geological counts, genera, distance, main star. Not kept (the lookup file's layout, plan-1.4.6 §96):
 * orbits and parents, rotation, tilt, compositions, materials, spectral class, luminosity. Parents are read from the
 * names ("A 1 a" orbits "A 1", "A 1" orbits star "A", a lone star's "1" orbits it): enough for the System map's tree.
 * Predictions run without the gas shares and the ice content.
 */
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import { journalSymbolKey, lastGameEnglishNames, type GameEnglishNames } from "./journalEnglish.js";

type Obj = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** EDEXO-API's genus bits (its journal.ts GENUS_BIT, the galaxy file's order) as the codex's genus tokens. */
const GENUS_TOKENS = [
  "$Codex_Ent_Aleoids_Genus_Name;",
  "$Codex_Ent_Bacterial_Genus_Name;",
  "$Codex_Ent_Cactoid_Genus_Name;",
  "$Codex_Ent_Clypeus_Genus_Name;",
  "$Codex_Ent_Conchas_Genus_Name;",
  "$Codex_Ent_Electricae_Genus_Name;",
  "$Codex_Ent_Fonticulus_Genus_Name;",
  "$Codex_Ent_Shrubs_Genus_Name;",
  "$Codex_Ent_Fumerolas_Genus_Name;",
  "$Codex_Ent_Fungoids_Genus_Name;",
  "$Codex_Ent_Osseus_Genus_Name;",
  "$Codex_Ent_Recepta_Genus_Name;",
  "$Codex_Ent_Stratum_Genus_Name;",
  "$Codex_Ent_Tubus_Genus_Name;",
  "$Codex_Ent_Tussocks_Genus_Name;",
  "$Codex_Ent_Sphere_Name;",
  "$Codex_Ent_Cone_Name;",
  "$Codex_Ent_Brancae_Name;",
  "$Codex_Ent_Tube_Name;",
  "$Codex_Ent_Vents_Name;",
  "$Codex_Ent_Ground_Struct_Ice_Name;",
];

export function genusTokensOf(genera: string | number | null | undefined): string[] {
  if (genera == null || genera === "") return [];
  let bits: bigint;
  try {
    bits = BigInt(genera);
  } catch {
    return [];
  }
  return GENUS_TOKENS.filter((_, i) => (bits >> BigInt(i)) & 1n);
}

const TERRAFORM = ["Not terraformable", "Candidate for terraforming", "Terraformed"];
const RING_LETTERS = "ABCDEFGH";

interface ApiBody {
  bodyId: number;
  /** Without the system's name in front; null for the system's own star. */
  name: string | null;
  kind: number | null;
}

/**
 * The parents chain of each body, read from the names (direct parent first, EDSM's `[{Planet: id}, {Star: id}]`):
 * the longest name that is a prefix of the body's and is a body itself; else the star its first word names; else
 * the main star. Barycentres are not named, so "AB 1" falls back to star A.
 */
export function parentsFromNames(bodies: ApiBody[]): Map<number, Array<Record<string, number>>> {
  const real = bodies.filter((b) => b.kind !== 3);
  const byName = new Map<string, ApiBody>();
  for (const b of real) if (b.name) byName.set(b.name, b);
  const main = real.find((b) => b.kind === 1 && (b.name == null || b.bodyId === 0)) ?? real.find((b) => b.kind === 1);
  const direct = new Map<number, ApiBody | null>();
  for (const b of real) {
    if (b === main || !b.name) {
      direct.set(b.bodyId, null);
      continue;
    }
    const words = b.name.split(" ");
    let parent: ApiBody | null = null;
    for (let n = words.length - 1; n >= 1 && !parent; n--) {
      const p = byName.get(words.slice(0, n).join(" "));
      if (p && p !== b) parent = p;
    }
    if (!parent && words.length > 1) {
      const star = byName.get(words[0]!.charAt(0));
      if (star && star.kind === 1 && star !== b) parent = star;
    }
    // A lone star's planets ("1") hang under the main star; a second star ("B") stays at the top.
    if (!parent && main && b.kind !== 1) parent = main;
    direct.set(b.bodyId, parent);
  }
  const out = new Map<number, Array<Record<string, number>>>();
  for (const b of real) {
    const chain: Array<Record<string, number>> = [];
    const seen = new Set<number>([b.bodyId]);
    for (let p = direct.get(b.bodyId) ?? null; p && !seen.has(p.bodyId); p = direct.get(p.bodyId) ?? null) {
      seen.add(p.bodyId);
      chain.push({ [p.kind === 1 ? "Star" : "Planet"]: p.bodyId });
    }
    out.set(b.bodyId, chain);
  }
  return out;
}

/** /v1/system/<id64>'s answer as a Spansh dump; null when it has no bodies. */
/**
 * EDEXO-API's species per body (other commanders' codex entries and organic scans, owner 2026-12-10) as a Spansh
 * system record's landmarks, so loggedSpeciesFromSystem reads them like Spansh's ("logged by others"). Symbols to the
 * game's English names (data/codex/game-english-names.json); a symbol it has no name for is left out. Null: none.
 */
export function edexoApiLoggedAsSpanshRecord(
  systemName: string,
  bodies: readonly Obj[],
  bio: unknown,
  names: GameEnglishNames | null = lastGameEnglishNames(),
): Obj | null {
  if (!bio || typeof bio !== "object" || !names) return null;
  const nameOf = (sym: string) => {
    const k = journalSymbolKey(sym);
    return names.game.get(k) ?? names.edsm.get(k) ?? null;
  };
  const relOf = new Map(bodies.map((b) => [num(b.bodyId), str(b.name)]));
  const out: Obj[] = [];
  for (const [id, list] of Object.entries(bio as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const bodyId = Number(id);
    // A body EDEXO-API has no row for has no name to put them on (not the main star's).
    if (!relOf.has(bodyId)) continue;
    const rel = relOf.get(bodyId);
    const landmarks: Obj[] = [];
    for (const s of list) {
      const species = s && typeof s === "object" ? nameOf(String((s as Obj).species ?? "")) : null;
      if (!species || landmarks.some((l) => l.subtype === species)) continue;
      landmarks.push({ type: species.split(" ")[0], subtype: species, value: 1 });
    }
    if (landmarks.length) out.push({ name: rel ? `${systemName} ${rel}` : systemName, landmarks });
  }
  return out.length ? { bodies: out } : null;
}

export function edexoApiSystemAsSpanshDump(answer: unknown): Obj | null {
  const root = answer && typeof answer === "object" ? (answer as Obj) : null;
  const sys = root?.system && typeof root.system === "object" ? (root.system as Obj) : null;
  const list = Array.isArray(root?.bodies) ? (root!.bodies as Obj[]) : [];
  const name = str(sys?.name);
  if (!sys || !name || !list.length) return null;
  const apiBodies: ApiBody[] = list
    .map((b) => ({ bodyId: num(b.bodyId) ?? -1, name: str(b.name), kind: num(b.kind) }))
    .filter((b) => b.bodyId >= 0);
  const parents = parentsFromNames(apiBodies);
  const bodies: Obj[] = [];
  for (const b of list) {
    const bodyId = num(b.bodyId);
    const kind = num(b.kind);
    // Barycentres carry nothing EDEXO-API keeps (no name, no orbit): left out, like Spansh's search results.
    if (bodyId == null || kind === 3) continue;
    const rel = str(b.name);
    const isStar = kind === 1;
    const bio = num(b.bio);
    const geo = num(b.geo);
    const genuses = genusTokensOf(b.genera as string | null);
    const counts: Obj = {};
    if (bio != null && bio > 0) counts["$SAA_SignalType_Biological;"] = bio;
    if (geo != null && geo > 0) counts["$SAA_SignalType_Geological;"] = geo;
    const rings = num(b.rings);
    const terraform = num(b.terraform);
    bodies.push({
      bodyId,
      name: rel ? `${name} ${rel}` : name,
      type: isStar ? "Star" : "Planet",
      subType: str(b.type) ?? "",
      distanceToArrival: num(b.distLs) ?? undefined,
      ...(typeof b.landable === "boolean" ? { isLandable: b.landable } : {}),
      gravity: num(b.gravity) ?? undefined,
      surfaceTemperature: num(b.temp) ?? undefined,
      surfacePressure: num(b.pressure) ?? undefined,
      atmosphereType: str(b.atmosphere) ?? undefined,
      volcanismType: str(b.volcanism) ?? undefined,
      ...(terraform != null && TERRAFORM[terraform] ? { terraformingState: TERRAFORM[terraform] } : {}),
      ...(isStar ? { solarMasses: num(b.mass) ?? undefined } : { earthMasses: num(b.mass) ?? undefined, radius: num(b.radius) ?? undefined }),
      ...(rings != null && rings > 0 ? { rings: Array.from({ length: rings }, (_, i) => ({ name: `${rel ? `${name} ${rel}` : name} ${RING_LETTERS[i] ?? "A"} Ring` })) } : {}),
      ...(Object.keys(counts).length || genuses.length ? { signals: { signals: counts, genuses } } : {}),
      parents: parents.get(bodyId) ?? [],
    });
  }
  if (!bodies.length) return null;
  const x = num(sys.x);
  const y = num(sys.y);
  const z = num(sys.z);
  // Not Spansh's dump shape: remoteSystems.ts shapeRemote reads it as the "logged by others" record for EDEXO-API.
  const logged = edexoApiLoggedAsSpanshRecord(name, list, root?.bio);
  return {
    ...(logged ? { edexoLogged: logged } : {}),
    system: {
      name,
      id64: Number(sys.id64),
      ...(x != null && y != null && z != null ? { coords: { x, y, z } } : {}),
      bodyCount: num(sys.fssBodies) ?? num(sys.bodies) ?? undefined,
      date: str(sys.updated) ?? undefined,
      bodies,
    },
  };
}

/**
 * One system from EDEXO-API as a Spansh dump: the dump, `null` when EDEXO-API does not know it (or has no bodies),
 * `undefined` when it could not be asked (the caller's backup decides).
 */
export async function edexoApiSystemDump(address: number, api: EdexoApiClient = sharedEdexoApi()): Promise<Obj | null | undefined> {
  if (!api.usable) return undefined;
  const r = await api.getJson<Obj>(`/v1/system/${Math.trunc(address)}`);
  if (r === undefined) return undefined;
  if (r === null) return null;
  return edexoApiSystemAsSpanshDump(r);
}

/** Systems per POST /v1/systems, and systems whose bodies per POST /v1/bodies (EDEXO-API's own caps). */
const SYSTEMS_PER_REQUEST = 1000;
const BODIES_PER_REQUEST = 200;

/**
 * Many systems from EDEXO-API as Spansh dumps, in a few requests (owner 2026-12-10: a 150-system route took 1.5
 * minutes one system at a time): which it knows (POST /v1/systems), then their bodies (POST /v1/bodies). Address ->
 * the dump, or `null` when it does not know the system or has no bodies of it; `undefined` when it could not be asked.
 */
export async function edexoApiSystemDumps(
  addresses: readonly number[],
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<Map<number, Obj | null> | undefined> {
  const ids = [...new Set(addresses.map((a) => Math.trunc(a)).filter((a) => a > 0))];
  const out = new Map<number, Obj | null>();
  const systems = new Map<number, Obj>();
  for (let i = 0; i < ids.length; i += SYSTEMS_PER_REQUEST) {
    if (!api.usable) return undefined;
    const chunk = ids.slice(i, i + SYSTEMS_PER_REQUEST);
    const r = await api.postJson<{ systems?: Record<string, unknown> }>("/v1/systems", { ids: chunk.map(String) });
    if (!r || !r.systems || typeof r.systems !== "object") return undefined;
    for (const id of chunk) {
      const s = r.systems[String(id)];
      if (s && typeof s === "object") systems.set(id, s as Obj);
      else out.set(id, null);
    }
  }
  const known = [...systems.keys()];
  for (let i = 0; i < known.length; i += BODIES_PER_REQUEST) {
    if (!api.usable) return undefined;
    const chunk = known.slice(i, i + BODIES_PER_REQUEST);
    const r = await api.postJson<{ bodies?: Record<string, unknown>; bio?: Record<string, unknown> }>("/v1/bodies", { ids: chunk.map(String) });
    if (!r || !r.bodies || typeof r.bodies !== "object") return undefined;
    for (const id of chunk) {
      const bodies = r.bodies[String(id)];
      const bio = r.bio && typeof r.bio === "object" ? (r.bio as Record<string, unknown>)[String(id)] : undefined;
      out.set(id, edexoApiSystemAsSpanshDump({ system: systems.get(id), bodies: Array.isArray(bodies) ? bodies : [], bio }));
    }
  }
  return out;
}
