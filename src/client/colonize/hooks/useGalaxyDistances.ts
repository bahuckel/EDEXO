import { colonizeApi } from "../api";
import { lookUpSystems } from "../systemLookup";
import { useEffect, useMemo, useRef, useState, startTransition } from "react";
import type { BasketCheckoutBundle } from "../../../shared/colonize/types";
import {
  collectGalaxyDistanceTargets,
  filterUnresolvedGalaxyDistanceTargets,
} from "../../../shared/colonize/galaxyDistanceTargets";
import {
  loadGalaxyDistanceCache,
  saveGalaxyDistanceCache,
  sanitizeGalaxyDistanceMap,
} from "../../../shared/colonize/systemDistanceLy";
import type { ShopHistoryEntry } from "../../../shared/colonize/shopHistory";
import { errText } from "../../../shared/colonize/formatPrice";

/**
 * Names the backend could not resolve stay in the missing-targets list forever, so without a
 * memory of what was already asked for they would be re-requested on every effect run. The TTL
 * keeps a later retry possible (the backend may learn the system from a newer dump).
 */
const DISTANCE_ATTEMPT_TTL_MS = 10 * 60 * 1000;

export function useGalaxyDistances(args: {
  api: typeof colonizeApi;
  constructionSiteRefs: string[];
  effectiveShopHistory: ShopHistoryEntry[];
  checkoutBundle: BasketCheckoutBundle | null;
  extraSellerSystems?: string[];
}) {
  const { api, constructionSiteRefs, effectiveShopHistory, checkoutBundle, extraSellerSystems } = args;
  const [systemDistanceLy, setSystemDistanceLy] = useState<Record<string, number>>(() => loadGalaxyDistanceCache());
  const [distanceResolveErr, setDistanceResolveErr] = useState<string | null>(null);
  const attemptedTargetsRef = useRef<Map<string, number>>(new Map());

  // The resolve effect must not depend on the distance map identity: every resolve writes a new
  // object, which would otherwise restart the effect and re-request the same names in a loop.
  const systemDistanceLyRef = useRef(systemDistanceLy);
  useEffect(() => {
    systemDistanceLyRef.current = systemDistanceLy;
  }, [systemDistanceLy]);

  const constructionSiteRefsRef = useRef(constructionSiteRefs);
  useEffect(() => {
    constructionSiteRefsRef.current = constructionSiteRefs;
  }, [constructionSiteRefs]);

  const missingTargetsRef = useRef<string[]>([]);

  const constructionSitesSig = useMemo(
    () =>
      constructionSiteRefs
        .map((s) => s.trim())
        .filter(Boolean)
        .sort()
        .join("\0"),
    [constructionSiteRefs],
  );

  const galaxyDistanceTargets = useMemo(
    () =>
      collectGalaxyDistanceTargets({
        shopHistory: effectiveShopHistory,
        checkoutBundle,
        extraSellerSystems,
      }),
    [effectiveShopHistory, checkoutBundle, extraSellerSystems],
  );

  const missingGalaxyDistanceTargets = useMemo(() => {
    const merged = sanitizeGalaxyDistanceMap({
      ...loadGalaxyDistanceCache(),
      ...systemDistanceLy,
    });
    return filterUnresolvedGalaxyDistanceTargets(constructionSiteRefs, galaxyDistanceTargets, merged);
  }, [constructionSiteRefs, galaxyDistanceTargets, systemDistanceLy]);

  const distanceResolveSig = useMemo(() => {
    const to = [...missingGalaxyDistanceTargets].sort().join("\0");
    return `${constructionSitesSig}→${to}`;
  }, [constructionSitesSig, missingGalaxyDistanceTargets]);

  // Declared before the resolve effect so the ref is current by the time that effect reads it.
  useEffect(() => {
    missingTargetsRef.current = missingGalaxyDistanceTargets;
  }, [missingGalaxyDistanceTargets]);

  useEffect(() => {
    if (!constructionSitesSig) return;
    const cached = loadGalaxyDistanceCache();
    if (!Object.keys(cached).length) return;
    startTransition(() => {
      setSystemDistanceLy((prev) => sanitizeGalaxyDistanceMap({ ...cached, ...prev }));
    });
  }, [constructionSitesSig]);

  useEffect(() => {
    const fromSystems = constructionSiteRefsRef.current;
    if (!fromSystems.length) return;
    const now = Date.now();
    const attempted = attemptedTargetsRef.current;
    for (const [key, at] of attempted) {
      if (now - at >= DISTANCE_ATTEMPT_TTL_MS) attempted.delete(key);
    }
    // With the sites it was asked for: a seller asked about before a site was added is missing its way from that one.
    const attemptKey = (name: string) => `${constructionSitesSig}→${name}`;
    const toSystems = missingTargetsRef.current.filter((name) => !attempted.has(attemptKey(name)));
    if (!toSystems.length) return;
    let cancelled = false;
    const CHUNK = 80;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          let merged = sanitizeGalaxyDistanceMap({
            ...loadGalaxyDistanceCache(),
            ...systemDistanceLyRef.current,
          });
          let lastErr: string | null = null;
          for (let i = 0; i < toSystems.length; i += CHUNK) {
            if (cancelled) return;
            const chunk = toSystems.slice(i, i + CHUNK);
            // Record the attempt before awaiting: a name the backend cannot resolve must not be
            // asked for again on the next effect run, or the request repeats forever.
            const attemptedAt = Date.now();
            for (const name of chunk) attemptedTargetsRef.current.set(attemptKey(name), attemptedAt);
            // With the planner's coordinates when they are asked for at the same time: one request (systemLookup.ts).
            const res = await lookUpSystems(api, { fromSystems, toSystems: chunk });
            if (!res.ok) {
              // A transport-level failure says nothing about the names, so let them be retried.
              for (const name of chunk) attemptedTargetsRef.current.delete(attemptKey(name));
              lastErr = res.err;
              continue;
            }
            merged = sanitizeGalaxyDistanceMap({
              ...merged,
              ...res.distances,
            });
            /*
              The list changed while this chunk was out: keep what came back. These names are marked as asked, so the
              next run skips them, and dropping the answer left them without a distance for ten minutes (review
              2026-10-24).
            */
            if (cancelled) {
              const kept = merged;
              startTransition(() => setSystemDistanceLy((prev) => sanitizeGalaxyDistanceMap({ ...prev, ...kept })));
              saveGalaxyDistanceCache(kept);
              return;
            }
          }
          if (cancelled) return;
          startTransition(() => {
            setSystemDistanceLy(merged);
            setDistanceResolveErr(lastErr);
          });
          saveGalaxyDistanceCache(merged);
        } catch (e) {
          if (!cancelled) {
            startTransition(() => setDistanceResolveErr(errText(e)));
          }
        }
      })();
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [distanceResolveSig, constructionSitesSig, api]);

  return {
    systemDistanceLy,
    setSystemDistanceLy,
    distanceResolveErr,
  };
}
