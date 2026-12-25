/**
 * What the app knows of one system besides its bodies, for the galaxy map's side panel: the visit, the bookmarks, the
 * points of interest and the carriers.
 */
import { parseBoxel } from "../shared/boxel.js";
import type { SystemAboutDTO } from "../shared/dto/systemAbout.js";
import { fullJumpRange } from "../shared/jumpRange.js";
import type { BookmarksService } from "./bookmarks.js";
import { boxelFrameFor } from "./boxelPositions.js";
import { carriersInSystem } from "./edastroCarriers.js";
import { queryPoi } from "./edastroPoi.js";
import type { GameStateStore } from "./gameState.js";

const CARRIERS_SHOWN = 6;

/** A system's address by its name: from the journals, else from a procedural name's own numbers. */
export function addressOfName(store: GameStateStore | null, name: string): string | null {
  const want = name.toLowerCase();
  for (const [addr, n] of store?.visitedSystems ?? []) if (n.toLowerCase() === want) return String(addr);
  const b = parseBoxel(name);
  const frame = b && b.index != null ? boxelFrameFor(b.prefix) : null;
  return frame ? String(frame.base + (BigInt(b!.index!) << frame.shift)) : null;
}

export function systemAbout(o: {
  name: string;
  addr: string | null;
  store: GameStateStore | null;
  bookmarks: Pick<BookmarksService, "forSystem"> | undefined;
}): SystemAboutDTO {
  const { name, store } = o;
  const addr = o.addr ?? addressOfName(store, name);
  const id = addr != null ? Number(addr) : NaN;
  const known = store != null && Number.isSafeInteger(id);
  const want = name.toLowerCase();
  const carriers = carriersInSystem(known || Number.isSafeInteger(id) ? id : null, name);
  return {
    name,
    addr,
    jumpLy: store ? fullJumpRange(store.jumpRange) : null,
    visitedAt: known ? (store.systemVisitedAt.get(id) ?? null) : null,
    visited: known && store.visitedSystems.has(id),
    firstDiscovered: known ? store.commanderDiscoveredSystem(id) : null,
    kind: known ? store.systemKind(id) : null,
    bookmarks: (o.bookmarks?.forSystem(Number.isSafeInteger(id) ? id : null, name) ?? []).map((b) => ({ body: b.body, tags: b.tags, note: b.note })),
    pois: queryPoi({ origin: null, search: name, limit: 500 })
      .filter((p) => p.system.toLowerCase() === want)
      // The rated and described ones first.
      .sort((p, q) => (q.rating ?? 0) - (p.rating ?? 0) || Number(!!q.summary) - Number(!!p.summary))
      .map((p) => ({ name: p.name, typeLabel: p.typeLabel, summary: p.summary, rating: p.rating, url: p.url })),
    carriers: { count: carriers.length, shown: carriers.slice(0, CARRIERS_SHOWN) },
  };
}
