/*
  The commander's radius records for the notices (notices.ts): what a scan counts for, the bests seeded from the store,
  how a record compares with EDAstro's galactic one, and the rows of Statistics → Records. Moved out of notices.ts
  unchanged (1.4.4 split).
*/
import { recordTypeLabel, type RecordRowDTO, type RecordSubject } from "../shared/notices.js";
import type { NoticesCore } from "./noticesCore.js";
import type { NoticesContext } from "./noticesTypes.js";
import { runSliced, runSync } from "./sliced.js";

export interface Best {
  largest: number;
  smallest: number;
  largestBody: string;
  smallestBody: string;
  count: number;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function recordKey(subject: RecordSubject, type: string): string {
  return `${subject}:${type}`;
}

/** A scan the records may count: the commander's own, with a radius. */
export function scanSubject(r: {
  starType?: string;
  planetClass?: string;
  radius?: number;
}): { subject: RecordSubject; type: string; radius: number } | null {
  const radius = r.radius;
  if (radius == null || !Number.isFinite(radius) || radius <= 0) return null;
  if (r.starType) return { subject: "star", type: r.starType, radius };
  if (r.planetClass) return { subject: "planet", type: r.planetClass, radius };
  return null;
}

/** EDAstro's record holder and the scan name the same body (case and spacing aside). */
export const sameBody = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
/**
 * EDAstro publishes radii rounded (the neutron star record: 13,335.87 m from a solar-radius figure), the journal to the
 * metre and beyond: within this share of the record it is the same size, not a new record (a tester, 2026-10-28:
 * "matched the galactic record but didn't beat it", announced as beyond at "13 km vs 13 km").
 */
const GALACTIC_TIE = 1e-5;
/** A personal record against EDAstro's galactic one: past it, level with it (or the holder itself), or short of it. */
export function versusGalactic(
  radius: number,
  bodyName: string,
  g: { radius: number; body: string },
  which: "largest" | "smallest",
): "beyond" | "ties" | "short" {
  if (sameBody(g.body, bodyName) || Math.abs(radius - g.radius) <= g.radius * GALACTIC_TIE) return "ties";
  return (which === "largest" ? radius > g.radius : radius < g.radius) ? "beyond" : "short";
}

/** The bests among every scan he has made, pausing after each. */
function* seedSteps(ctx: NoticesContext): Generator<void, Map<string, Best>> {
  const m = new Map<string, Best>();
  for (const r of ctx.allScans()) {
    yield;
    if (r.edsmHydrated || r.isSynthetic || r.playerScanned === false) continue;
    const s = scanSubject(r);
    if (!s) continue;
    const k = recordKey(s.subject, s.type);
    const name = r.bodyName || r.starSystem || "";
    const b = m.get(k);
    if (!b) m.set(k, { largest: s.radius, smallest: s.radius, largestBody: name, smallestBody: name, count: 1 });
    else {
      b.count++;
      if (s.radius > b.largest) {
        b.largest = s.radius;
        b.largestBody = name;
      }
      if (s.radius < b.smallest) {
        b.smallest = s.radius;
        b.smallestBody = name;
      }
    }
  }
  return m;
}

export const seed = (ctx: NoticesContext): Map<string, Best> => runSync(seedSteps(ctx));

/** The bests gathered ahead of the first scan, in slices; a line that changes his scans meanwhile leaves them to it. */
export async function seedAhead(c: NoticesCore, ctx: NoticesContext): Promise<void> {
  if (c.bests || !c.state.prefs.records) return;
  const mine = (c.seeding = {});
  const bests = await runSliced(seedSteps(ctx));
  if (c.seeding === mine) c.bests ??= bests;
}

/** The service's `records`: every type's records, the commander's and EDAstro's (Statistics → Records). */
export function recordRows(c: NoticesCore, ctx: NoticesContext): RecordRowDTO[] {
  c.bests ??= seed(ctx);
  const rows: RecordRowDTO[] = [];
  for (const [key, b] of c.bests) {
    const colon = key.indexOf(":");
    const subject = key.slice(0, colon) as RecordSubject;
    const type = key.slice(colon + 1);
    rows.push({
      key,
      subject,
      type,
      label: capitalise(recordTypeLabel(subject, type)),
      count: b.count,
      largest: { radius: b.largest, body: b.largestBody },
      smallest: { radius: b.smallest, body: b.smallestBody },
      galactic: ctx.galacticRecord?.(key) ?? null,
    });
  }
  return rows.sort((a, b) => (a.subject === b.subject ? a.label.localeCompare(b.label) : a.subject === "star" ? -1 : 1));
}
