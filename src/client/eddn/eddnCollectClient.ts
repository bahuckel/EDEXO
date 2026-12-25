/**
 * The EDDN watch tab's collector (server/eddn/collector.ts, `/api/eddn/collect/*`): small fetch helpers and the value
 * formatting the views share. A failed request reads as null: the view keeps what it showed.
 */
import {
  EDDN_FIELDS,
  type EddnBodyRowDTO,
  type EddnCodexRowDTO,
  type EddnCollectRule,
  type EddnCollectStatusDTO,
  type EddnFieldValue,
  type EddnScoreRowDTO,
} from "@shared/eddnCollect";
import { isGiantStarType, starTypeLabel } from "@shared/starTypeNames";
import { lyFrom, type Place } from "../commanderPosition";

export interface EddnBodyDetail extends EddnBodyRowDTO {
  codex: { token: string; name: string; biology: boolean; region: string | null; newInRegion: boolean; at: string }[];
}

export interface EddnScoreboard {
  days: number;
  rows: EddnScoreRowDTO[];
  rules: string[];
  caveats: string[];
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const j = (await r.json()) as T & { ok?: boolean };
    return j && j.ok !== false ? j : null;
  } catch {
    return null;
  }
}

async function send<T>(url: string, method: "POST" | "DELETE", body?: unknown): Promise<(T & { ok: boolean; error?: string }) | { ok: false; error: string }> {
  try {
    const r = await fetch(url, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const j = (await r.json().catch(() => null)) as (T & { ok: boolean; error?: string }) | null;
    return j ?? { ok: false, error: `HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

const dirText = (d: 1 | -1 | undefined) => (d === 1 ? "asc" : d === -1 ? "desc" : undefined);

/** A table's sort: { column, 1 up / -1 down }. */
export type EddnSort = { key: string; dir: 1 | -1 };

/**
 * A header clicked: the same column turns round; another starts biggest first for numbers and times, A to Z for
 * names (owner 2026-12-04: every EDDN watch column sorts both ways).
 */
export function nextEddnSort(s: EddnSort, key: string, numeric: boolean): EddnSort {
  return s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: numeric ? -1 : 1 };
}

export const eddnCollect = {
  status: () => getJson<EddnCollectStatusDTO>("/api/eddn/collect/status"),
  rules: async () => (await getJson<{ rules: EddnCollectRule[] }>("/api/eddn/collect/rules"))?.rules ?? null,
  putRule: (rule: Partial<EddnCollectRule>) => send<{ rule: EddnCollectRule; rules: EddnCollectRule[] }>("/api/eddn/collect/rules", "POST", rule),
  testRule: (rule: Partial<EddnCollectRule>) =>
    send<{ pending: number; kept: number; sample: EddnBodyRowDTO[] }>("/api/eddn/collect/rules/test", "POST", rule),
  moveRule: (id: string, by: 1 | -1) =>
    send<{ rules: EddnCollectRule[] }>(`/api/eddn/collect/rules/${encodeURIComponent(id)}/move`, "POST", { by }),
  deleteRule: (id: string) => send<{ rules: EddnCollectRule[] }>(`/api/eddn/collect/rules/${encodeURIComponent(id)}`, "DELETE"),
  bodies: (q: { q?: string; rule?: string; sort?: string; dir?: 1 | -1; page?: number; size?: number }) =>
    getJson<{ total: number; all?: number; rows: EddnBodyRowDTO[] }>(`/api/eddn/collect/bodies${qs({ ...q, dir: dirText(q.dir) })}`),
  body: async (key: string) => (await getJson<{ body: EddnBodyDetail }>(`/api/eddn/collect/bodies/${encodeURIComponent(key)}`))?.body ?? null,
  deleteBody: (key: string) => send<object>(`/api/eddn/collect/bodies/${encodeURIComponent(key)}`, "DELETE"),
  clearBodies: () => send<{ removed: number }>("/api/eddn/collect/bodies", "DELETE"),
  clearCodex: () => send<{ removed: number }>("/api/eddn/collect/codex", "DELETE"),
  codex: (q: { q?: string; new?: boolean; sort?: string; dir?: 1 | -1; page?: number; size?: number }) =>
    getJson<{ total: number; all?: number; rows: EddnCodexRowDTO[] }>(`/api/eddn/collect/codex${qs({ ...q, dir: dirText(q.dir) })}`),
  scoreboard: (days: number) => getJson<EddnScoreboard>(`/api/eddn/collect/scoreboard${qs({ days })}`),
};

/** "1,234 ly" from where the commander is now; empty when that is not known. */
export function eddnAwayText(here: Place | null | undefined, r: { pos?: Place | null; distanceLy: number | null }): string {
  const ly = lyFrom(here, r.pos, r.distanceLy);
  return ly == null ? "" : `${Math.round(ly).toLocaleString("en-US")} ly`;
}

const FIELD = new Map(EDDN_FIELDS.map((f) => [f.key, f]));

/** A field's value in words: "41.2 M cr", "0.31 g", "yes", "Stratum, Bacterium", "—" when unknown. */
export function eddnValueText(key: string, v: EddnFieldValue | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") {
    if (key === "bioValue" || key === "bioValueTop") return v >= 1e6 ? `${(v / 1e6).toFixed(1)} M cr` : `${Math.round(v).toLocaleString("en-US")} cr`;
    if (key === "gravityG") return `${v.toFixed(2)} g`;
    if (key === "surfaceTempK") return `${Math.round(v)} K`;
    if (key === "surfacePressureAtm") return `${v < 0.01 ? v.toExponential(1) : v.toFixed(2)} atm`;
    if (key === "distanceFromYouLy" || key === "distanceFromSolLy") return `${Math.round(v).toLocaleString("en-US")} ly`;
    if (key === "distanceLs") return `${Math.round(v).toLocaleString("en-US")} ls`;
    if (key === "radiusKm") return `${Math.round(v).toLocaleString("en-US")} km`;
    if (key === "heliumPct") return `${v.toFixed(1)} %`;
    return Number.isInteger(v) ? v.toLocaleString("en-US") : v.toFixed(2);
  }
  return String(v);
}

export const eddnFieldLabel = (key: string): string => FIELD.get(key)?.label ?? key;

/** A kept body in one line: "Helium gas giant · 3 species · 41.2 M cr". */
export function eddnBodySummary(v: EddnBodyRowDTO["values"]): string {
  const parts: string[] = [];
  if (v.starType) parts.push(isGiantStarType(String(v.starType)) ? starTypeLabel(String(v.starType)) : `${String(v.starType)} star`);
  else if (v.planetClass) parts.push(String(v.planetClass));
  if (v.greenGasGiant === true) parts.push("green gas giant");
  else if (v.greenGasGiantLikely === true) parts.push("green gas giant (likely)");
  if (v.landable === true && typeof v.gravityG === "number") parts.push(`landable ${v.gravityG.toFixed(2)} g`);
  if (typeof v.bioSignals === "number" && v.bioSignals > 0) parts.push(`${v.bioSignals} bio`);
  if (Array.isArray(v.species) && v.species.length) parts.push(v.species.join(", "));
  else if (Array.isArray(v.genera) && v.genera.length) parts.push(v.genera.join(", "));
  if (typeof v.bioValue === "number" && v.bioValue > 0) parts.push(eddnValueText("bioValue", v.bioValue));
  if (v.codexNewInRegion === true) parts.push("codex entry new in region");
  return parts.join(" · ") || "body";
}

/** What the fields of a kept body are grouped under. */
export const EDDN_GROUPS: readonly [string, string][] = [
  ["life", "Life"],
  ["finds", "Finds"],
  ["signals", "Signals"],
  ["planet", "Planet"],
  ["atmosphere", "Atmosphere"],
  ["star", "Stars"],
  ["place", "Place"],
  ["meta", "Upload"],
];
