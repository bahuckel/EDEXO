/** The buying list: checkout over the buy index, per-material listings, and distances. */
import { resolveCoordMapForSystems, resolveSystemDistanceMap } from "../galaxySystemCoords";
import { buildPlanMaterialListingsFromIndex } from "../planMaterialListings";
import { runBasketCheckout } from "../spanshCheckout";
import { errMessage, type ColonizeHandlers, type IpcContext } from "./handlerTypes";
import {
  asRecord,
  parseCheckoutItems,
  parseConstructionDepots,
  parseDistanceBySystem,
  parseDockedStation,
  parseSystemNames,
} from "./payload";

/** Coordinates per request: a cold look-up of this many is a few EDSM batches. */
const COORDS_REQUEST_CAP = 400;

export function checkoutHandlers({ store, buyIndex }: IpcContext) {
  return {
    /** Coordinates for the planner's seller-to-seller legs (S-13) and the sites' distances, in one request (R2). */
    resolveSystems: async (payload) => {
      if (!payload || typeof payload !== "object") return { ok: false as const, err: "Invalid payload." };
      const p = asRecord(payload);
      const systems = parseSystemNames(p.systems).slice(0, COORDS_REQUEST_CAP);
      /** Untrimmed on purpose, as before: the pair keys are built from the names as sent. */
      const names = (raw: unknown) =>
        Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
      const fromSystems = names(p.fromSystems);
      const toSystems = names(p.toSystems);
      try {
        // Coordinates first: the distances below then find most of them in the cache this filled.
        const coords = systems.length ? Object.fromEntries(await resolveCoordMapForSystems(systems)) : {};
        let distances: Record<string, number> = {};
        if (fromSystems.length && toSystems.length) {
          distances = await resolveSystemDistanceMap(fromSystems, toSystems);
          if (Object.keys(distances).length) store.applyJournalShopDistances(distances, fromSystems);
        }
        return { ok: true as const, coords, distances };
      } catch (e) {
        return { ok: false as const, err: errMessage(e) };
      }
    },

    getDepotMaterialListings: async (payload) => {
      if (!payload || typeof payload !== "object") return { ok: false as const, err: "Invalid payload." };
      const p = asRecord(payload);
      const referenceSystem = typeof p.referenceSystem === "string" ? p.referenceSystem.trim() : "";
      const distanceOrigin = typeof p.distanceOrigin === "string" ? p.distanceOrigin.trim() : referenceSystem;
      const needsRaw = Array.isArray(p.needs) ? p.needs : [];
      const needs = needsRaw
        .map((row) => {
          if (!row || typeof row !== "object") return null;
          const r = row as { id?: unknown; label?: unknown; quantityTons?: unknown };
          const id = typeof r.id === "string" ? r.id.trim() : "";
          const label = typeof r.label === "string" ? r.label.trim() : id;
          const quantityTons =
            typeof r.quantityTons === "number" && Number.isFinite(r.quantityTons)
              ? Math.max(1, Math.ceil(r.quantityTons))
              : 1;
          if (!id) return null;
          return { id, label, quantityTons };
        })
        .filter((n): n is { id: string; label: string; quantityTons: number } => n != null);
      if (!referenceSystem || !needs.length) {
        return { ok: false as const, err: "Reference system and materials required." };
      }
      const constructionDepots = parseConstructionDepots(p.constructionDepots);
      const distanceBySystem = parseDistanceBySystem(p.distanceBySystem);
      try {
        const index = buyIndex();
        await index.load();
        index.sanitizeSellHits();
        if (constructionDepots.length) index.purgeConstructionDepotStations(constructionDepots);
        const listings = buildPlanMaterialListingsFromIndex({
          index,
          journalShops: store.getJournalShopRecords(),
          needs,
          referenceSystem,
          distanceOrigin,
          distanceBySystem,
          constructionDepots,
        });
        return { ok: true as const, listings };
      } catch (e) {
        return { ok: false as const, err: errMessage(e) };
      }
    },

    /** One request for all construction refs, from the saved sellers unless `live` asks Spansh and EDSM now. */
    checkoutBasketMulti: async (payload) => {
      if (!payload || typeof payload !== "object") return { ok: false as const, err: "Invalid payload." };
      const p = asRecord(payload);
      /*
        The docked market is read from this server's own journal folder, never from a folder the request names
        (review 2026-11-07 §7).
      */
      const journalDir = store.getJournalDir().trim() || null;
      const refs = parseSystemNames(p.referenceSystems);
      if (!refs.length) return { ok: false as const, err: "No reference systems." };
      const items = parseCheckoutItems(p.items);
      if (items.length === 0) return { ok: false as const, err: "Basket is empty." };
      const dockedStation = parseDockedStation(p.dockedStation);
      const constructionDepots = parseConstructionDepots(p.constructionDepots);
      const index = buyIndex();
      try {
        const plans: Awaited<ReturnType<typeof runBasketCheckout>>[] = [];
        for (const ref of refs) {
          plans.push(
            await runBasketCheckout({
              referenceSystem: ref,
              items,
              journalDir,
              dockedStation,
              constructionDepots,
              index,
              live: p.live === true,
            }),
          );
          // Keep the event loop breathing between refs.
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        return { ok: true as const, bundle: { plans } };
      } catch (e) {
        return { ok: false as const, err: errMessage(e) };
      }
    },
  } satisfies Partial<ColonizeHandlers>;
}
