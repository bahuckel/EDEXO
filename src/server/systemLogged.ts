/**
 * Has anyone logged a system? EDSM and Spansh are asked themselves, one by name and one by address: each has systems the
 * other lacks (a log sent to EDSM alone never reaches Spansh, nor EDEXO-API, which reads Spansh), so no other source can
 * answer for them. EDSM is left out while its Receive box is empty (Options › Online data).
 *
 * Asked for the few systems a list wants to be sure of (the Wolf-Rayets he plots to, server/wolfRayetList.ts), never for
 * a whole list. EDSM takes the names together and is asked once more for who logged a system it has. Its systems come from
 * jumps, so one it has was visited, scanned or not; a system Spansh has without a body may be there from a plotted route
 * alone. Nothing here waits: an answer is there the next time it is read.
 */
import type { LoggedAnswer, SystemLogged } from "../shared/dto/systemLogged.js";
import { edsmAllowed } from "./lookupPolicy.js";
import { edsmGate, fetchJson, HttpStatusError, JSON_HEADERS, spanshGate, type HttpGate } from "./colonize/httpGate.js";

const EDSM_SYSTEMS_URL = "https://www.edsm.net/api-v1/systems";
const EDSM_BODIES_URL = "https://www.edsm.net/api-system-v1/bodies";
const SPANSH_SYSTEM_URL = "https://spansh.co.uk/api/system";
const TIMEOUT_MS = 20_000;
/** Systems asked for at once. */
export const LOGGED_AT_ONCE = 40;
/** "Not there", or the name alone, is asked again after this long: somebody may have logged it since. */
export const NONE_FOR_MS = 60 * 60_000;
/** A service that gave no answer is asked again after this long. */
export const FAILED_FOR_MS = 60_000;

export interface LoggedSystem {
  name: string;
  address: string;
}

type Service = "edsm" | "spansh";
interface Kept extends LoggedAnswer {
  /** When it was asked. */
  at: number;
  /** On its way; the answer before stays shown until the new one is here. */
  busy: boolean;
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const key = (name: string) => name.trim().toLowerCase();

/** The first to log a body of the system on EDSM (`api-system-v1/bodies`), and the day; or that none is logged. */
export function edsmFirstLogged(answer: unknown): Pick<LoggedAnswer, "by" | "on" | "unscanned"> {
  const bodies = obj(answer)?.bodies;
  if (Array.isArray(bodies) && !bodies.length) return { unscanned: true };
  let first: { by?: string; on: string } | null = null;
  for (const b of Array.isArray(bodies) ? bodies : []) {
    const d = obj(obj(b)?.discovery);
    const on = typeof d?.date === "string" && /^\d{4}-\d\d-\d\d/.test(d.date) ? d.date : null;
    if (!on || (first && first.on <= on)) continue;
    first = { on, ...(typeof d!.commander === "string" && d!.commander.trim() ? { by: d!.commander.trim() } : {}) };
  }
  return first ? { ...first, on: first.on.slice(0, 10) } : {};
}

export class SystemLoggedLookup {
  private readonly kept = new Map<string, Record<Service, Kept>>();

  constructor(private readonly deps: { edsm?: HttpGate; spansh?: HttpGate; now?: () => number } = {}) {}

  /** What the two say of the system at `address`; undefined while neither was asked. */
  answer(address: string): SystemLogged | undefined {
    const k = this.kept.get(address);
    const read = ({ at: _at, busy: _busy, ...answer }: Kept): LoggedAnswer => answer;
    return k && { edsm: k.edsm.at < 0 && !edsmAllowed() ? { state: "off" } : read(k.edsm), spansh: read(k.spansh) };
  }

  /** Ask about the systems that have no fresh answer. Never throws; the promise is for tests. */
  async request(systems: readonly LoggedSystem[]): Promise<void> {
    const now = this.now();
    const wanted = (service: Service) => systems.slice(0, LOGGED_AT_ONCE).filter((s) => this.due(s.address, service, now));
    const edsm = edsmAllowed() ? wanted("edsm") : [];
    const spansh = wanted("spansh");
    for (const s of edsm) this.start(s.address, "edsm", now);
    for (const s of spansh) this.start(s.address, "spansh", now);
    await Promise.all([edsm.length ? this.askEdsm(edsm) : undefined, ...spansh.map((s) => this.askSpansh(s))]);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private due(address: string, service: Service, now: number): boolean {
    const k = this.kept.get(address)?.[service];
    if (!k || k.at < 0) return true;
    if (k.busy || k.state === "known") return false;
    return now - k.at >= (k.state === "failed" ? FAILED_FOR_MS : NONE_FOR_MS);
  }

  private start(address: string, service: Service, now: number): void {
    const fresh = (): Kept => ({ state: "asking", at: -1, busy: false });
    const k = this.kept.get(address) ?? { edsm: fresh(), spansh: fresh() };
    k[service] = { ...k[service], at: now, busy: true };
    this.kept.set(address, k);
  }

  private settle(address: string, service: Service, answer: LoggedAnswer): void {
    this.kept.get(address)![service] = { ...answer, at: this.now(), busy: false };
  }

  private async askEdsm(systems: readonly LoggedSystem[]): Promise<void> {
    const gate = this.deps.edsm ?? edsmGate;
    let there: Set<string>;
    try {
      const q = new URLSearchParams();
      for (const s of systems) q.append("systemName[]", s.name);
      q.set("showId", "1");
      const rows = await fetchJson(gate, `${EDSM_SYSTEMS_URL}?${q}`, { timeoutMs: TIMEOUT_MS });
      // EDSM lists the systems it has, so one left out is not there; anything but a list is no answer.
      if (!Array.isArray(rows)) throw new Error("EDSM sent no list");
      there = new Set(rows.map((r) => key(String(obj(r)?.name ?? ""))));
    } catch {
      for (const s of systems) this.settle(s.address, "edsm", { state: "failed" });
      return;
    }
    for (const s of systems) {
      if (!there.has(key(s.name))) {
        this.settle(s.address, "edsm", { state: "none" });
        continue;
      }
      const who = await fetchJson(gate, `${EDSM_BODIES_URL}?systemName=${encodeURIComponent(s.name)}`, { timeoutMs: TIMEOUT_MS }).catch(() => null);
      this.settle(s.address, "edsm", { state: "known", ...edsmFirstLogged(who) });
    }
  }

  private async askSpansh(s: LoggedSystem): Promise<void> {
    const state = await this.spanshHas(s.address).catch((): LoggedAnswer["state"] => "failed");
    this.settle(s.address, "spansh", { state });
  }

  private async spanshHas(address: string): Promise<LoggedAnswer["state"]> {
    const res = await (this.deps.spansh ?? spanshGate).fetch(`${SPANSH_SYSTEM_URL}/${address}`, { headers: JSON_HEADERS }, { timeoutMs: TIMEOUT_MS });
    const answer = obj(await res.json().catch(() => null));
    const record = obj(answer?.record);
    if (res.ok) return !record ? "failed" : Array.isArray(record.bodies) && record.bodies.length ? "known" : "name";
    // Its own words for a system it does not have; any other 404 says nothing about the system.
    if (res.status === 404 && /could not find/i.test(String(answer?.error ?? ""))) return "none";
    throw new HttpStatusError(res.status);
  }
}

/** The app's one look-up, so an answer is kept while it runs. */
export const systemLogged = new SystemLoggedLookup();
