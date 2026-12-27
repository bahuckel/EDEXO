/**
 * The NSP card for one system (shared/nspOutlook.ts has the what and why): what the journals and
 * EDAstro know, else a prediction from the region, the main star and — with the EDAstro phenomena
 * download — how many phenomena lie within 100 ly.
 *
 * Cost: the phenomena are ~97,000 systems, walked once per call (well under a millisecond). The answer
 * is kept per system until the phenomena file or the journals change.
 */
import { nspFamilyLabel, nspSystemsView, readNspStatus, type NspSystemsView } from "./edastroNsp.js";
import {
  isNspCodexName,
  NSP_NEARBY_RADIUS_LY,
  nspCardWorthShowing,
  nspGuessWhy,
  nspPredict,
  type NspCodexDTO,
  type NspOutlookDTO,
} from "../shared/nspOutlook.js";
import { regionJoinKey } from "../shared/regionMap.js";

const memo = new Map<string, NspOutlookDTO>();

/** Per store: the region the commander is in, and the system where the card gave its chance (null: not yet). */
const regionTold = new WeakMap<object, { region: string | null; systemAddress: number | null }>();

/**
 * A rich region's chance is said once (owner 2026-11-27: "just shown once when you get into the
 * sector"): on the first system since the commander came into the region where the card shows that
 * line. Later systems there get `regionKnown`, so the card shows only for what the system adds or for
 * what is known there. `current`: the commander's own system; a system he only views never moves the
 * memory. Kept for the run of the app: after a restart the line shows once more.
 */
export function nspRegionOnce(owner: object, dto: NspOutlookDTO, current: boolean): NspOutlookDTO {
  let told = regionTold.get(owner);
  if (!told) regionTold.set(owner, (told = { region: null, systemAddress: null }));
  if (current && dto.region && dto.region !== told.region) {
    told.region = dto.region;
    told.systemAddress = null;
  }
  const line = dto.guess?.regionReason;
  if (!line || dto.region !== told.region) return dto;
  if (told.systemAddress == null) {
    if (current && nspCardWorthShowing(dto) && nspGuessWhy(dto) === line) told.systemAddress = dto.systemAddress;
    return dto;
  }
  return told.systemAddress === dto.systemAddress ? dto : { ...dto, regionKnown: true };
}

/** The entries of one system against his Codex of its region (`region|entry` keys, GameStateStore.codexMapLogged). */
function codexOf(region: string | null, entries: readonly { id: string; name: string }[], logged: ReadonlySet<string>): NspCodexDTO | null {
  if (!region) return null;
  const at = `${regionJoinKey(region)}|`;
  const has = (e: { id: string }) => logged.has(at + e.id);
  let inRegion = 0;
  for (const k of logged) if (k.startsWith(at) && isNspCodexName(k.slice(at.length))) inRegion++;
  return { have: entries.filter(has).map((e) => e.name), missing: entries.filter((e) => !has(e)).map((e) => e.name), inRegion };
}

/** The system's place in EDAstro's phenomena, or -1. */
function rowOf(v: NspSystemsView, systemAddress: number): number {
  for (let i = 0; i < v.count; i++) if (v.address(i) === systemAddress) return i;
  return -1;
}

/** What the FSS signal's notice adds: is the phenomenon here in his Codex, as far as EDAstro or the Codex itself can say. */
export function nspCodexNote(systemAddress: number, region: string, logged: ReadonlySet<string>): string | null {
  const v = nspSystemsView();
  const here = v ? rowOf(v, systemAddress) : -1;
  const c = codexOf(region, v && here >= 0 ? v.entries(here) : [], logged)!;
  if (c.missing.length) return `EDAstro has ${c.missing.join(", ")} here: not in your Codex yet`;
  if (c.have.length) return `EDAstro has ${c.have.join(", ")} here: in your Codex`;
  return c.inRegion ? null : `your Codex has none from ${region} yet`;
}

export function nspOutlook(o: {
  systemAddress: number;
  position: { x: number; y: number; z: number } | null;
  seen: readonly string[];
  region: string | null;
  /** The system's main star, journal `StarType` (null when not scanned). */
  starType: string | null;
  /** Every codex entry he logged (GameStateStore.codexMapLogged). */
  codexLogged: ReadonlySet<string>;
}): NspOutlookDTO {
  const st = readNspStatus();
  const key = `${o.systemAddress}|${st.haveData ? st.fetchedAtMs : 0}|${o.seen.join(",")}|${o.region}|${o.starType}|${o.codexLogged.size}`;
  const hit = memo.get(key);
  if (hit) return hit;

  const v = st.haveData ? nspSystemsView() : null;
  const here = v ? rowOf(v, o.systemAddress) : -1;
  let nearest: NspOutlookDTO["nearest"] = [];
  let nearby: number | null = null;
  if (v && o.position) {
    const p = o.position;
    nearby = 0;
    const byName = new Map<string, { name: string; system: string; distanceLy: number }>();
    for (let i = 0; i < v.count; i++) {
      if (i === here) continue;
      const d = Math.hypot(v.x(i) - p.x, v.y(i) - p.y, v.z(i) - p.z);
      if (d <= NSP_NEARBY_RADIUS_LY) nearby++;
      if (d > 1500) continue;
      // One entry per family: four colours of metallic crystals in one system are one kind.
      for (const id of v.ids(i)) {
        const name = nspFamilyLabel(id);
        const cur = byName.get(name);
        if (!cur || d < cur.distanceLy)
          byName.set(name, { name, system: v.name(i), distanceLy: Math.round(d) });
      }
    }
    nearest = [...byName.values()].sort((a, b) => a.distanceLy - b.distanceLy).slice(0, 4);
  }
  const guess =
    o.region || o.starType ? nspPredict({ region: o.region, starType: o.starType, nearby }) : null;
  const dto: NspOutlookDTO = {
    systemAddress: o.systemAddress,
    seen: [...o.seen],
    logged: v && here >= 0 ? [...new Set(v.ids(here).map(nspFamilyLabel))] : [],
    loggedDetail: v && here >= 0 ? v.names(here) : [],
    guess,
    nearest,
    region: o.region,
    codex: codexOf(o.region, v && here >= 0 ? v.entries(here) : [], o.codexLogged),
  };
  if (memo.size > 200) memo.clear();
  memo.set(key, dto);
  return dto;
}
