/**
 * The jumps between a route's stops, for its table (galaxy3d/NeutronHopTable.tsx, SpanshStopTable.tsx): each stretch of
 * more than one jump asked for once (`POST /api/neutron/between`), in the route's order, a long one part by part. Kept
 * for as long as the window: the drawer opened again, or the same route flown, asks nothing.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { BetweenAnswerDTO, BetweenAskDTO, BetweenStopDTO } from "@shared/dto/neutron";

/** What is known of each stretch, by its key; `more`: the part still to ask for. */
const kept = new Map<string, { stops: BetweenStopDTO[]; more: BetweenAskDTO | null }>();
/** More than a route has stops: the first stretches of a long one stay while its last ones come in. */
const KEPT_MAX = 6_000;
const NONE: readonly BetweenStopDTO[] = [];
/** Every list on show draws again when stars come in, whichever of them asked. */
const lists = new Set<() => void>();
let drawn = 0;
const listen = (draw: () => void) => {
  lists.add(draw);
  return () => void lists.delete(draw);
};

export const betweenKey = (a: BetweenAskDTO): string =>
  [a.from.x, a.from.y, a.from.z, a.to.name, a.to.x, a.to.y, a.to.z, a.jumps, a.boosted, a.rangeLy, a.boost, a.scoop, a.inject?.tier, a.inject?.count].join("|");

async function askPart(ask: BetweenAskDTO, signal: AbortSignal): Promise<BetweenAnswerDTO | null> {
  try {
    const r = await fetch("/api/neutron/between", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ask), signal });
    // Refused (more jumps than are looked up): that stretch stays without names, the ones after it are asked for.
    if (r.status === 400) return { stops: [], more: null, asked: true };
    const a = r.ok ? ((await r.json()) as BetweenAnswerDTO) : null;
    return a && Array.isArray(a.stops) ? a : null;
  } catch {
    return null;
  }
}

/** The stops known so far of each stretch, by its key; draws again as they come in. */
export function useBetween(stretches: readonly BetweenAskDTO[]): (key: string) => readonly BetweenStopDTO[] {
  useSyncExternalStore(listen, () => drawn);
  const wanted = stretches.map(betweenKey).join("\n");
  useEffect(() => {
    const gone = new AbortController();
    void (async () => {
      for (const first of stretches) {
        const key = betweenKey(first);
        let ask = kept.has(key) ? kept.get(key)!.more : first;
        while (ask && !gone.signal.aborted) {
          const a = await askPart(ask, gone.signal);
          // EDEXO's server not reached: what came is shown, and the rest asked for when the list opens next.
          if (!a || gone.signal.aborted) return;
          // The other list on show (a new plan beside the route flown) had the same part meanwhile: on from there.
          const now = kept.get(key);
          if (now && now.more !== ask) {
            ask = now.more;
            continue;
          }
          const stops = [...(kept.get(key)?.stops ?? []), ...a.stops];
          if (kept.size >= KEPT_MAX && !kept.has(key)) kept.delete(kept.keys().next().value!);
          kept.set(key, { stops, more: a.more });
          drawn++;
          for (const draw of lists) draw();
          // EDEXO-API switched off or not answering: the other stretches still get their rows, without names, and all
          // of them are asked for again the next time. The server asks nothing while it knows that.
          if (!a.asked) unfinished.add(key);
          ask = a.more;
        }
      }
    })();
    return () => {
      gone.abort();
      for (const key of unfinished) kept.delete(key);
      unfinished.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stretches by what is in them, not by their array
  }, [wanted]);
  return (key) => kept.get(key)?.stops ?? NONE;
}

/** Stretches EDEXO-API did not answer in full: asked for again the next time. */
const unfinished = new Set<string>();
