/**
 * What the Boxels screen is sent: its side list after every scan carries no flight orders (every saved boxel's were
 * 2.5 MB); the stops of a boxel flown in the shortest order come with the table, for the ticked boxels.
 */
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { createHttpServer } from "../src/server/httpServer.js";
import { createSavedBoxels } from "../src/server/savedBoxels.js";
import type { BoxelTableDTO, SavedBoxelDTO } from "../src/shared/boxel.js";
import type { AppSnapshot } from "../src/shared/types.js";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

async function start(store?: GameStateStore) {
  const boxels = createSavedBoxels({ filePath: null });
  const shortest = boxels.add("Eol Prou AB-C d1-30")!.id;
  boxels.setShortest(shortest, true);
  boxels.setSkipped(shortest, 4, true);
  const byNumber = boxels.add("Eol Prou AB-C c1-12")!.id;
  const { server, listening } = createHttpServer({
    port: 0,
    bindHost: "127.0.0.1",
    lanKey: "test-lan-key-0123456789",
    savedBoxels: boxels,
    ...(store ? { getJournalStore: () => store } : {}),
    getSnapshot: () => ({ port: 7111 }) as unknown as AppSnapshot,
    getStatus: () => ({ ok: true }) as never,
    getCommanderPosition: () => null,
    getCommanderSystem: () => null,
  });
  await listening;
  closers.push(() => new Promise((r) => server.close(() => r())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async <T,>(p: string): Promise<T> => (await (await fetch(base + p)).json()) as T;
  const patch = async (id: string, body: object) => {
    const r = await fetch(`${base}/api/boxels/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, items: ((await r.json()) as { items: SavedBoxelDTO[] }).items };
  };
  return { shortest, byNumber, get, patch };
}

describe("the saved boxels as the screen reads them", () => {
  it("the list says where to fly next and how far it all is, without the stops", async () => {
    const { shortest, byNumber, get } = await start();
    const { items } = await get<{ items: SavedBoxelDTO[] }>("/api/boxels");
    expect(items).toHaveLength(2);
    for (const b of items) expect(b).not.toHaveProperty("order");
    const b = items.find((x) => x.id === shortest)!;
    expect(b).toMatchObject({ shortest: true, end: 30, skipped: [4] });
    expect(b.next).toMatch(/^Eol Prou AB-C d1-\d+$/);
    expect(items.find((x) => x.id === byNumber)!.next).toBe("Eol Prou AB-C c1-0");
  });

  it("the table brings the stops of the boxel asked for: what is left, each once, its first the list's next", async () => {
    const { shortest, get } = await start();
    const { items } = await get<{ items: SavedBoxelDTO[] }>("/api/boxels");
    const table = await get<BoxelTableDTO>(`/api/boxels/table?ids=${shortest}`);
    expect(table.boxels).toHaveLength(1);
    const listed = items.find((x) => x.id === shortest)!;
    const { order, ...rest } = table.boxels[0]!;
    expect(rest).toEqual(listed);
    expect([...order!.map((o) => o.n)].sort((a, b) => a - b)).toEqual(Array.from({ length: 31 }, (_, n) => n).filter((n) => n !== 4));
    if (listed.placed) expect(listed.next).toBe(`${listed.prefix}${order![0]!.n}`);
  });

  it("skips any system it lists, past the saved end too once one further on was flown", async () => {
    const store = new GameStateStore();
    store.visitedSystems.set(4242424242421, "Eol Prou AB-C c1-16");
    const { byNumber, patch } = await start(store);
    const of = (items: SavedBoxelDTO[]) => items.find((x) => x.id === byNumber)!;
    const skipped = await patch(byNumber, { skip: 14 });
    expect(skipped.status).toBe(200);
    expect(of(skipped.items)).toMatchObject({ end: 16, skipped: [14] });
    expect(of((await patch(byNumber, { skip: 14, on: false })).items).skipped).toEqual([]);
    // Not in the list: still refused.
    expect((await patch(byNumber, { skip: 17 })).status).toBe(400);
  });

  it("a boxel flown by number has none there either", async () => {
    const { byNumber, get } = await start();
    const table = await get<BoxelTableDTO>(`/api/boxels/table?ids=${byNumber}`);
    expect(table.boxels.map((b) => [b.id, b.order])).toEqual([[byNumber, undefined]]);
  });
});
