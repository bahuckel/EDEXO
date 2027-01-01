/**
 * The Search the galaxy panel's state (GalaxySearchPanel.tsx): the catalogue and region list it fetches, what the
 * pickers hold, the two searches and what each applies to the map, and the option lists the pickers draw. Moved
 * out of the component unchanged (1.4.4 §4); the hooks run in the order they always did.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  GalaxyBodyScanDTO,
  GalaxyRegionsDTO,
  GalaxySpeciesCatalogueDTO,
  GalaxySpeciesOptionDTO,
  GalaxyValueSearchDTO,
} from "@shared/types";
import { TIER_DSS, crFmt, cr } from "../galaxySearchShared";
import type { GalaxySearchApplied } from "../galaxySearchShared";
import { jsonOrNull } from "../http";

export function useGalaxySearch({
  onApply,
  commanderRegionId,
}: {
  onApply: (applied: GalaxySearchApplied | null) => void;
  commanderRegionId?: number | null;
}) {
  const [cat, setCat] = useState<GalaxySpeciesCatalogueDTO | null>(null);
  const [result, setResult] = useState<GalaxyValueSearchDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [minCr, setMinCr] = useState(0);
  const [genusDir, setGenusDir] = useState("");
  const [speciesId, setSpeciesId] = useState("");
  const [needDss, setNeedDss] = useState(false);
  const [listOpen, setListOpen] = useState(false);

  /*
    The second question this panel can ask.

    "Recorded" is a sighting somebody logged; "possible" is a body whose conditions suit the plant
    in a system nobody has walked. They share the genus and species pickers because they are the
    same question about the same organism — what changes is who is being asked.
  */
  const [mode, setMode] = useState<"recorded" | "possible">("recorded");
  const [regions, setRegions] = useState<GalaxyRegionsDTO | null>(null);
  const [regionId, setRegionId] = useState(0);
  const [wantFss, setWantFss] = useState(true);
  const [wantDss, setWantDss] = useState(false);
  const [wantWalked, setWantWalked] = useState(false);
  /*
    A floor on "does this body have biology at all", from the gravity curve in the commander's own
    journals (server/gravityBiologyOdds.ts). Off by default: the shortlist's gates are a superset of
    the matcher's, and a curve measured from one commander's flying should narrow the list only when
    he says so.
  */
  const [minGravityOdds, setMinGravityOdds] = useState(0);
  const [scan, setScan] = useState<GalaxyBodyScanDTO | null>(null);
  const [scanListOpen, setScanListOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/galaxy/species");
        if (!res.ok) {
          if (!cancelled) setError("This build has no galaxy index.");
          return;
        }
        const j = (await res.json()) as GalaxySpeciesCatalogueDTO;
        if (!cancelled) setCat(j);
      } catch {
        if (!cancelled) setError("Could not reach the server.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /*
    The body file is optional and local — it is built from a galaxy dump and never ships — so a 404
    here is the ordinary case, not a failure. The mode switch simply does not appear.
  */
  useEffect(() => {
    let cancelled = false;
    fetch("/api/galaxy/regions")
      .then(jsonOrNull<GalaxyRegionsDTO>)
      .then((j) => {
        if (!cancelled && j) setRegions(j);
      })
      .catch(() => {
        /* no body file, no predicted search */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Open on the commander's own region once both halves are known, and never override a choice. */
  useEffect(() => {
    if (regionId === 0 && commanderRegionId && regions?.available) setRegionId(commanderRegionId);
  }, [commanderRegionId, regions, regionId]);

  const genera = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of cat?.species ?? []) m.set(s.genusDir, s.genusName);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [cat]);

  const speciesOfGenus = useMemo<GalaxySpeciesOptionDTO[]>(
    () => (cat?.species ?? []).filter((s) => !genusDir || s.genusDir === genusDir),
    [cat, genusDir],
  );

  /** A named species already fixes the price; see the header. */
  const priceLocked = speciesId !== "";

  /** Counts the searches, the clears and the mode switches: an answer that comes after a newer one is thrown away. */
  const asked = useRef(0);

  const run = useCallback(async () => {
    const mine = ++asked.current;
    setBusy(true);
    setError(null);
    try {
      const q = new URLSearchParams({ limit: "200" });
      q.set("minCr", String(priceLocked ? 0 : minCr));
      if (speciesId) q.set("species", speciesId);
      else if (genusDir) q.set("genus", genusDir);
      if (needDss) q.set("tiers", String(TIER_DSS));
      const res = await fetch(`/api/galaxy/worth?${q.toString()}`);
      if (!res.ok) {
        if (mine === asked.current) setError("This build has no galaxy index.");
        return;
      }
      const j = (await res.json()) as GalaxyValueSearchDTO;
      if (mine !== asked.current) return;
      setResult(j);
      // A list left open from the previous search would sit over the new map showing old rows.
      setListOpen(false);

      /*
        The map is told what was *searched*, not what is selected: the pickers can be fiddled with
        for a while before anybody presses the button, and redrawing the galaxy on each keystroke of
        thought is how a map becomes unusable.
      */
      const chosen = cat?.species.find((s) => s.speciesId === speciesId) ?? null;
      const genusName = chosen?.genusName ?? genera.find(([dir]) => dir === genusDir)?.[1] ?? null;
      const rows = j.spread?.length ? j.spread : (j.hits ?? []);
      onApply({
        genus: genusName ? genusName.toLowerCase() : null,
        species: chosen ? chosen.displayName.toLowerCase() : null,
        label: chosen?.displayName ?? genusName ?? "everything recorded",
        hits: rows.map((h) => ({
          systemAddress: h.systemAddress,
          starSystem: h.starSystem,
          x: h.x,
          y: h.y,
          z: h.z,
          distanceLy: h.distanceLy,
          note: `${cr(h.systemCr)} recorded`,
        })),
        spreadCells: j.spreadCells ?? 0,
        matchedSystems: j.matchedSystems,
      });
    } catch {
      if (mine === asked.current) setError("Could not reach the server.");
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  }, [minCr, genusDir, speciesId, needDss, priceLocked, cat, genera, onApply]);

  const runPossible = useCallback(async () => {
    const mine = ++asked.current;
    setBusy(true);
    setError(null);
    try {
      const q = new URLSearchParams({ limit: "200", regionId: String(regionId) });
      if (speciesId) q.set("species", speciesId);
      else if (genusDir) q.set("genus", genusDir);
      q.set("fss", wantFss ? "1" : "0");
      q.set("dss", wantDss ? "1" : "0");
      q.set("walked", wantWalked ? "1" : "0");
      if (minGravityOdds > 0) q.set("minGravityOdds", String(minGravityOdds));
      const res = await fetch(`/api/galaxy/possible?${q.toString()}`);
      if (!res.ok) {
        if (mine === asked.current) setError("This machine has no galaxy body file.");
        return;
      }
      const j = (await res.json()) as GalaxyBodyScanDTO;
      if (mine !== asked.current) return;
      setScan(j);
      setScanListOpen(false);

      const chosen = cat?.species.find((s) => s.speciesId === speciesId) ?? null;
      const genusName = chosen?.genusName ?? genera.find(([dir]) => dir === genusDir)?.[1] ?? null;
      const rows = j.spread?.length ? j.spread : (j.hits ?? []);
      onApply({
        /*
          No taxon for the sector filter, on purpose. Those names narrow the map to the sectors
          where the corpus has *recorded* the species, and every mark in this mode is somewhere it
          has not — the map would hide exactly the ground the answer is about.
        */
        genus: null,
        species: null,
        label: `${chosen?.displayName ?? genusName ?? "biology"} — possible in ${j.regionName ?? "this region"}`,
        hits: rows.map((h) => ({
          systemAddress: h.systemAddress,
          starSystem: h.starSystem,
          x: h.x,
          y: h.y,
          z: h.z,
          distanceLy: h.distanceLy,
          note: `${h.bodies.length} bod${h.bodies.length === 1 ? "y" : "ies"} could hold it`,
        })),
        spreadCells: j.spreadCells ?? 0,
        matchedSystems: j.matchedSystems,
      });
    } catch {
      if (mine === asked.current) setError("Could not reach the server.");
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  }, [regionId, speciesId, genusDir, wantFss, wantDss, wantWalked, minGravityOdds, cat, genera, onApply]);

  const clear = useCallback(() => {
    asked.current++;
    setBusy(false);
    setGenusDir("");
    setSpeciesId("");
    setMinCr(0);
    setNeedDss(false);
    setResult(null);
    setScan(null);
    setListOpen(false);
    setScanListOpen(false);
    onApply(null);
  }, [onApply]);

  /** Switching the question throws away the other question's answer rather than leaving it on the map. */
  const switchMode = useCallback(
    (next: "recorded" | "possible") => {
      if (next === mode) return;
      asked.current++;
      setBusy(false);
      setMode(next);
      setResult(null);
      setScan(null);
      setListOpen(false);
      setScanListOpen(false);
      onApply(null);
    },
    [mode, onApply],
  );

  const hits = result?.hits ?? [];
  const possible = mode === "possible";
  const scanBodies = scan?.hits.reduce((n, h) => n + h.bodies.length, 0) ?? 0;
  /** Nothing chosen searches every species in the region, which is slow and answers nothing. */
  const canScan = regionId > 0 && (speciesId !== "" || genusDir !== "") && (wantFss || wantDss);

  const genusOptions = [
    { value: "", label: "Any genus" },
    ...genera.map(([dir, name]) => ({ value: dir, label: name })),
  ];
  const speciesOptions = [
    { value: "", label: "Any species" },
    ...speciesOfGenus.map((s) => ({
      value: s.speciesId,
      label: `${s.displayName} — ${cr(s.baseCr)} (${crFmt.format(s.systemCount)} systems)`,
    })),
  ];
  const regionOptions = [
    { value: "0", label: "Choose a region" },
    ...(regions?.regions ?? []).map((r) => ({
      value: String(r.regionId),
      label: `${r.name} (${crFmt.format(r.systemCount)})`,
    })),
  ];
  const onGenus = (v: string) => {
    setGenusDir(v);
    setSpeciesId("");
  };

  return {
    cat,
    result,
    busy,
    error,
    minCr,
    setMinCr,
    genusDir,
    speciesId,
    setSpeciesId,
    needDss,
    setNeedDss,
    listOpen,
    setListOpen,
    regions,
    regionId,
    setRegionId,
    wantFss,
    setWantFss,
    wantDss,
    setWantDss,
    wantWalked,
    setWantWalked,
    minGravityOdds,
    setMinGravityOdds,
    scan,
    scanListOpen,
    setScanListOpen,
    priceLocked,
    run,
    runPossible,
    clear,
    switchMode,
    hits,
    possible,
    scanBodies,
    canScan,
    genusOptions,
    speciesOptions,
    regionOptions,
    onGenus,
  };
}

/** Everything the panel's parts read from {@link useGalaxySearch}. */
export type GalaxySearchState = ReturnType<typeof useGalaxySearch>;
