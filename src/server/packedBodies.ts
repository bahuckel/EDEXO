/**
 * The bodies of every system flown, packed system by system (packedBySystem.ts): 51,781 in 4,019 systems on the owner's
 * journals, 65 MB as objects and about 10 packed.
 *
 * Most of them are bare rock, and what walks over all of them (the galaxy map, My discoveries, the backlog, the colour
 * sweep) asks about life. So each system keeps its bodies' ids and one short row per body with life ({@link BodyLife})
 * beside its pack, and those walks unpack nothing.
 */
import type { BodyExoState } from "../shared/types.js";
import { bodyIdOfBodyKey, bodyKey, systemAddressOfBodyKey } from "../shared/bodyKey.js";
import { decodeBody, encodeBody } from "./journalMergeCacheEncoding.js";
import { PackedBySystem, type PackedRows } from "./packedBySystem.js";
import type { SoldScanLists } from "./soldScanLists.js";

/** What is known of the life on a body, for a walk over many: one for each body with signals, genera or plants. */
export interface BodyLife extends Pick<BodyExoState, "key" | "systemAddress" | "bodyId" | "biologicalSignals" | "organicGenusLocks" | "confirmedVariants"> {
  /** Its genera are known from the DSS. */
  genusKnown: boolean;
  /** Its scan says it can be landed on. */
  landable: boolean;
}

export interface BodiesPacked extends PackedRows {
  ids: number[][];
  life: BodyLife[][];
}

interface Known {
  ids: number[];
  life: BodyLife[];
}

function lifeOf(b: BodyExoState): BodyLife[] {
  const genusKnown = !!b.genusHints?.length;
  if (b.biologicalSignals == null && !genusKnown && !b.organicGenusLocks?.length && !b.confirmedVariants?.length) return [];
  return [
    {
      key: b.key,
      systemAddress: b.systemAddress,
      bodyId: b.bodyId,
      biologicalSignals: b.biologicalSignals ?? null,
      genusKnown,
      landable: b.scan?.Landable === true,
      organicGenusLocks: b.organicGenusLocks ?? [],
      confirmedVariants: b.confirmedVariants ?? [],
    },
  ];
}

export class PackedBodies extends PackedBySystem<BodyExoState> {
  constructor(private readonly soldLists: SoldScanLists) {
    super();
  }

  protected override toPack(body: BodyExoState): unknown {
    return encodeBody(bodyKey(body.systemAddress, body.bodyId), body);
  }
  protected override fromPack(raw: unknown): BodyExoState {
    const { systemAddress, bodyId } = raw as BodyExoState;
    const body = decodeBody(bodyKey(systemAddress, bodyId), raw as Record<string, unknown>);
    this.soldLists.restore([body]);
    return body;
  }
  protected override beforePack(systemAddress: number): void {
    this.known(systemAddress);
  }

  private known(systemAddress: number): Known {
    return this.fact(systemAddress, "known", (rows) => ({ ids: rows.map((b) => b.bodyId), life: rows.flatMap(lifeOf) }));
  }

  /** Every body with signals, genera or plants. */
  *withLife(): Generator<BodyLife> {
    for (const systemAddress of this.systemAddresses()) yield* this.known(systemAddress).life;
  }

  /** The life on one body; undefined when nothing is known of any. */
  life(key: string): BodyLife | undefined {
    return this.known(systemAddressOfBodyKey(key)).life.find((l) => l.key === key);
  }

  /** The body's record was sold: its scan reads the lists they share from there (soldScanLists.ts). */
  sold(key: string, row: Parameters<SoldScanLists["sold"]>[1]): void {
    this.soldLists.sold(this.edit(key), row);
  }

  override has(key: string): boolean {
    return this.known(systemAddressOfBodyKey(key)).ids.includes(bodyIdOfBodyKey(key));
  }
  override *keys(): MapIterator<string> {
    for (const systemAddress of this.systemAddresses()) for (const id of this.known(systemAddress).ids) yield bodyKey(systemAddress, id);
  }

  override packed(): BodiesPacked {
    const known = [...this.systemAddresses()].map((a) => this.known(a));
    return { ...super.packed(), ids: known.map((k) => k.ids), life: known.map((k) => k.life) };
  }
  override holdPacked(p: BodiesPacked): void {
    super.holdPacked(p);
    for (const [i, systemAddress] of p.systems.entries()) this.holdFact(systemAddress, "known", { ids: p.ids[i]!, life: p.life[i]! } satisfies Known);
  }
}
