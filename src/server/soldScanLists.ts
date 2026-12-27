/**
 * A sold body's scan without lists of its own.
 *
 * A body keeps the journal's scan of it (`body.scan`, what the species matching reads) beside its exploration record.
 * Read from one journal line the two held the same materials, gases and crust, so the lists cost nothing twice. Packed
 * by system (packedSoldScans.ts) the sold record no longer holds them as objects, and the bodies would keep them alone:
 * 22 MB on the owner's journals, most of what packing saves. So a sold body's scan reads those lists from its packed
 * record, as properties of its own that look them up: `scan.materials`, a copy `{ ...scan }`, JSON and a structured
 * clone all see an ordinary list.
 *
 * Only for a scan that is replaced whole and never edited, which `body.scan` is: the three properties cannot be set.
 */
import type { BodyExoState, ExplorationScanRecord, PlanetScan } from "../shared/types.js";
import { bodyKey } from "../shared/bodyKey.js";
import { samePairs } from "./intern.js";

const LISTS = ["materials", "atmosphereComposition", "composition"] as const;
type List = (typeof LISTS)[number];
type Row = Pick<ExplorationScanRecord, List>;

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";

function sameList(list: List, a: unknown, b: unknown): boolean {
  if (!isObject(a) || !isObject(b)) return false;
  if (a === b) return true;
  if (list !== "composition") return samePairs(a as never, b);
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

const reads = (scan: object, list: List): boolean => Object.getOwnPropertyDescriptor(scan, list)?.get !== undefined;

/** The scan's own values and, as bits in {@link LISTS}' order, the lists it reads from its sold record (journal cache). */
export function splitSoldLists(scan: PlanetScan): { own: Record<string, unknown>; soldLists: number } {
  let soldLists = 0;
  LISTS.forEach((list, i) => {
    if (reads(scan, list)) soldLists |= 1 << i;
  });
  if (!soldLists) return { own: { ...scan }, soldLists };
  const own: Record<string, unknown> = {};
  for (const k of Object.keys(scan) as (keyof PlanetScan)[]) {
    const i = LISTS.indexOf(k as List);
    if (i < 0 || !(soldLists & (1 << i))) own[k] = scan[k];
  }
  return { own, soldLists };
}

export class SoldScanLists {
  /** The same getters on every scan, so all of them share a shape and the getters take no memory of their own. */
  private readonly props: Record<List, PropertyDescriptor>;
  /** The scan asked last and its record: a species match reads one body's lists hundreds of times. */
  private lastScan: PlanetScan | null = null;
  private lastRow: Row | undefined;

  constructor(private readonly rowOf: (key: string) => Row | undefined) {
    const prop = (list: List): PropertyDescriptor => {
      const read = (scan: PlanetScan) => this.row(scan)?.[list];
      return {
        get(this: PlanetScan) {
          return read(this);
        },
        enumerable: true,
        configurable: true,
      };
    };
    this.props = { materials: prop("materials"), atmosphereComposition: prop("atmosphereComposition"), composition: prop("composition") };
  }

  private row(scan: PlanetScan): Row | undefined {
    if (scan !== this.lastScan) {
      this.lastRow = this.rowOf(bodyKey(scan.SystemAddress, scan.BodyID));
      this.lastScan = scan;
    }
    return this.lastRow;
  }

  /**
   * The scan with these lists read from its record. Built by leaving the lists out, not key by key: V8 keeps an object
   * filled by computed keys in its slow form, 1,900 bytes a scan instead of 510.
   */
  private borrow(scan: PlanetScan, lists: readonly List[]): PlanetScan {
    const own = splitSoldLists(scan).own as Partial<Record<List, unknown>>;
    const { materials, atmosphereComposition, composition, ...out }: typeof own = own;
    const kept = { materials, atmosphereComposition, composition };
    for (const list of LISTS) {
      if (lists.includes(list)) Object.defineProperty(out, list, this.props[list]);
      else if (list in own) Object.defineProperty(out, list, { value: kept[list], enumerable: true, configurable: true, writable: true });
    }
    return out as unknown as PlanetScan;
  }

  /** The body's record was sold: the lists its scan shares with it are read from there from now on. */
  sold(body: BodyExoState | undefined, row: Row): void {
    const scan = body?.scan;
    if (!scan) return;
    const lists = LISTS.filter((l) => !reads(scan, l) && sameList(l, scan[l], row[l]));
    if (!lists.length) return;
    const had = LISTS.filter((l) => reads(scan, l));
    body.scan = this.borrow(scan, [...had, ...lists]);
  }

  /** Bodies out of their pack or an older journal cache: the ones written without lists (`soldLists`) read them here again. */
  restore(bodies: Iterable<BodyExoState>): void {
    for (const body of bodies) {
      const { soldLists, ...scan } = (body.scan ?? {}) as PlanetScan & { soldLists?: number };
      if (soldLists) body.scan = this.borrow(scan, LISTS.filter((_, i) => soldLists & (1 << i)));
    }
  }

  clear(): void {
    this.lastScan = null;
    this.lastRow = undefined;
  }
}
