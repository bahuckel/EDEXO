/**
 * Marks the new stations whose services are not all open yet, for lists that come from the station file: it can't tell
 * them apart, as Spansh's "Construction" stays on a station for good. EDEXO-API (from 0.1.35 on) lists the ones a
 * docking found so since the game's last weekly restart.
 */
import { edexoApiFirst } from "./lookupPolicy.js";
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import { displayStationName } from "./stationsIndex.js";
import { TtlCache } from "../shared/colonize/ttlCache.js";

interface Deploying {
  /** The restart that ends it. */
  until: string;
  stations: Set<string>;
}

/** A search waits no longer than this for the list and goes without it then; the next one has it. */
const WAIT_MS = 1_500;
const kept = new TtlCache<"list", Promise<Deploying | null>>({ max: 1, ttlMs: 5 * 60_000, now: () => Date.now() });
export function clearDeploying(): void {
  kept.clear();
}

const keyOf = (r: { name: string; system: string }) => `${r.system}|${displayStationName(r.name)}`.toLowerCase();

/** The list; an empty one from a service that does not have it yet, null when it did not answer. */
async function ask(api: EdexoApiClient): Promise<Deploying | null> {
  const { value } = await api.getJsonAnswer<{ until: string; stations: { name: string; system: string }[] }>("/v1/stations/deploying");
  if (value === undefined) return null;
  return { until: value?.until ?? "", stations: new Set((value?.stations ?? []).map(keyOf)) };
}

export async function markDeploying<T extends { name: string; system: string; deployingUntil?: string | null }>(
  rows: T[],
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<T[]> {
  if (!rows.length || !edexoApiFirst("markets") || !api.usable) return rows;
  let asked = kept.get("list");
  if (!asked) {
    const now = ask(api).catch(() => null);
    kept.set("list", (asked = now));
    void now.then((list) => {
      if (!list && kept.get("list") === now) kept.delete("list");
    });
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), WAIT_MS)));
  const list = await Promise.race([asked, late]);
  clearTimeout(timer);
  if (!list?.stations.size) return rows;
  return rows.map((r) => (!r.deployingUntil && list.stations.has(keyOf(r)) ? { ...r, deployingUntil: list.until } : r));
}
