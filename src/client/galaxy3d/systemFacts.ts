/**
 * What the server knows of a picked system, asked once and kept a minute: a pick shows it in several places of the side
 * panel, and going back to a system does not ask again.
 */
import { useEffect, useState } from "react";
import type { RouteSystemValuesDTO } from "@shared/dto/routeSystem";
import type { GalaxySystemDTO } from "@shared/types";
import type { SystemAboutDTO } from "@shared/dto/systemAbout";
import { jsonOrNull, jsonOrThrow } from "../http";
import type { SpanshFindHit } from "./mapConstants";

const KEEP_MS = 60_000;
const KEPT_MAX = 60;
const kept = new Map<string, { at: number; answer: Promise<unknown> }>();

/** Forget the answers (tests). */
export function forgetSystemFacts(): void {
  kept.clear();
}

function ask<T>(key: string, get: () => Promise<T>): Promise<T> {
  const had = kept.get(key);
  if (had && Date.now() - had.at < KEEP_MS) return had.answer as Promise<T>;
  const answer = get();
  kept.delete(key);
  kept.set(key, { at: Date.now(), answer });
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
  answer.catch(() => kept.delete(key));
  return answer;
}

/** `get()` for `key`: "loading" while it runs, "error" when it fails; null without a key. */
function useAsked<T>(key: string | null, get: () => Promise<T>): T | "loading" | "error" | null {
  const [v, setV] = useState<{ key: string; is: T | "error" } | null>(null);
  useEffect(() => {
    if (key == null) return;
    let live = true;
    ask(key, get).then(
      (is) => live && setV({ key, is }),
      () => live && setV({ key, is: "error" }),
    );
    return () => {
      live = false;
    };
    // `get` belongs to the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (key == null) return null;
  return v?.key === key ? v.is : "loading";
}

/** The galaxy index's record of a system, by its place in the index or by its address. */
export function useIndexSystem(by: { ordinal: number } | { addr: string } | null): GalaxySystemDTO | "loading" | "error" | null {
  const q = !by ? null : "ordinal" in by ? `i=${by.ordinal}` : `addr=${encodeURIComponent(by.addr)}`;
  return useAsked(q && `index|${q}`, () => fetch(`/api/galaxy/system?${q}`).then(jsonOrThrow<GalaxySystemDTO>));
}

/** The system's bodies, valued and counted (`/api/route/system-values`). */
export function useSystemValues(addr: string | null, name: string): RouteSystemValuesDTO | "loading" | "error" | null {
  return useAsked(addr == null ? null : `values|${addr}`, () =>
    fetch(`/api/route/system-values?addr=${encodeURIComponent(addr!)}&name=${encodeURIComponent(name)}`).then(jsonOrThrow<RouteSystemValuesDTO>),
  );
}

/** A name of its own ("Colonia") says no address: the name search knows it. */
async function addressBySearch(name: string): Promise<string | null> {
  const j = await fetch(`/api/system/spansh-search?q=${encodeURIComponent(name)}`)
    .then(jsonOrNull<{ systems?: SpanshFindHit[] }>)
    .catch(() => null);
  const hit = j?.systems?.find((r) => r.starSystem.toLowerCase() === name.toLowerCase());
  return hit ? String(hit.systemAddress) : null;
}

/** The visit, bookmarks, points of interest and carriers, and the system's address (`/api/system/about`). */
export function useSystemAbout(system: { name: string; addr: string | null } | null): SystemAboutDTO | "loading" | "error" | null {
  return useAsked(system ? `about|${system.addr ?? ""}|${system.name}` : null, async () => {
    const q = new URLSearchParams({ name: system!.name, ...(system!.addr ? { addr: system!.addr } : {}) });
    const d = await fetch(`/api/system/about?${q}`).then(jsonOrThrow<SystemAboutDTO>);
    return d.addr == null ? { ...d, addr: await addressBySearch(d.name) } : d;
  });
}
