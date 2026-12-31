/**
 * The Neutron route drawer's system search (NeutronDrawer.tsx): what a typed name finds in the galaxy map's index,
 * the stations, Spansh and EDSM, merged into one list as the answers come in.
 */
import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { GalaxyFindDTO } from "@shared/dto/galaxy";
import { FROM_NAME_SHORT } from "@shared/fromNameWords";
import { jsonOrNull } from "../http";
import type { Stop } from "./neutronTypes";

/** A search hit: a stop, with the label the pick list shows when it is not the name alone. */
export type FoundStop = Stop & { label?: string };

/*
  The galaxy map's index holds systems with biology recorded (and the commander's own): a system without, the
  destination of a trip to a station, was "Nothing matches" (owner, 2026-10-30: Stuemeae FG-Y d7561, Explorer's
  Anchorage). The stations by name, then Spansh's name search, which gives any system it knows with its place, and
  EDSM's (plan 1.3.4 S-4: any system a stop, "even Spansh/EDSM found systems"), asked at the same time, listed after.
*/
export function useSystemSearch(query: string, setFound: Dispatch<SetStateAction<FoundStop[]>>): void {
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setFound([]);
    // Until the answer comes, only the rows that hold what is typed now: Enter took one of the search before.
    setFound((was) => was.filter((r) => (r.label ?? r.name).toLowerCase().includes(q.toLowerCase())));
    const ac = new AbortController();
    const merged: (Stop & { label?: string })[] = [];
    const have = new Set<string>();
    // A system placed from its name (queue item 5): offered after Spansh's and EDSM's real positions.
    let fromName: (Stop & { label?: string })[] = [];
    const add = (rows: (Stop & { label?: string })[]) => {
      for (const r of rows) {
        const k = r.name.toLowerCase();
        if (have.has(k)) continue;
        have.add(k);
        merged.push(r);
      }
      if (!ac.signal.aborted) setFound(merged.slice(0, 40));
    };
    type Hit = { systemAddress: number; starSystem: string; x?: number; y?: number; z?: number };
    // Who answered the name search: EDEXO-API while it is online (owner 2026-12-10: "Lookups should show EDEXO-API").
    let namedBy = "Spansh";
    const named = (url: string): Promise<Hit[]> =>
      fetch(url, { signal: ac.signal })
        .then(jsonOrNull<{ systems?: Hit[]; source?: "edexo-api" | "spansh" }>)
        .then((j) => {
          if (j?.source === "edexo-api" && url.includes("spansh-search")) namedBy = "EDEXO-API";
          return j?.systems ?? [];
        })
        .catch(() => []);
    // The name typed in full first: Spansh's and EDSM's completion list near names in their own order.
    const rows = (hits: Hit[], source: string) =>
      hits
        .filter((s) => s.x != null && s.y != null && s.z != null)
        .sort((a, b) => Number(b.starSystem.toLowerCase() === q.toLowerCase()) - Number(a.starSystem.toLowerCase() === q.toLowerCase()))
        .map((s) => ({ name: s.starSystem, x: s.x!, y: s.y!, z: s.z!, address: s.systemAddress, label: `${s.starSystem} · ${source}` }));
    const t = window.setTimeout(() => {
      const remote =
        q.length < 3
          ? null
          : { spansh: named(`/api/system/spansh-search?q=${encodeURIComponent(q)}`), edsm: named(`/api/system/edsm-search?q=${encodeURIComponent(q)}`) };
      void fetch(`/api/galaxy/find?q=${encodeURIComponent(q)}`, { signal: ac.signal })
        .then(jsonOrNull<GalaxyFindDTO>)
        .then((j: GalaxyFindDTO | null) => {
          add(
            (j?.systems ?? [])
              .filter((s) => !s.fromName)
              .slice(0, 30)
              .map((s) => ({ name: s.name, x: s.x, y: s.y, z: s.z, ...(s.addr ? { address: Number(s.addr) } : {}) })),
          );
          // Placed from its name (queue item 5): after Spansh and EDSM, whose positions are real.
          fromName = (j?.systems ?? [])
            .filter((s) => s.fromName)
            .map((s) => ({ name: s.name, x: s.x, y: s.y, z: s.z, ...(s.addr ? { address: Number(s.addr) } : {}), label: `${s.name} · ${FROM_NAME_SHORT}` }));
          add((j?.stations ?? []).slice(0, 10).map((s) => ({ name: s.system, x: s.x, y: s.y, z: s.z, label: `${s.name} · ${s.system}` })));
        })
        .catch(() => undefined)
        .then(async () => {
          if (remote) {
            const hits = await remote.spansh;
            add(rows(hits, namedBy));
            add(rows(await remote.edsm, "EDSM"));
          }
          add(fromName);
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      ac.abort();
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setFound is the state setter, which holds still
  }, [query]);
}
