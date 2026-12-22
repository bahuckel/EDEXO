/** Search → Ask Spansh about the system typed in. */
import { saveSellersOfSystem } from "../spanshSystemSellers";
import { errMessage, type ColonizeHandlers, type IpcContext } from "./handlerTypes";
import { asRecord, parseConstructionDepots, trimmedString } from "./payload";

export function spanshSystemHandlers({ store, buyIndex }: IpcContext) {
  return {
    askSpanshForSystem: async (payload) => {
      try {
        const snap = store.getSnapshot();
        return await saveSellersOfSystem({
          systemName: trimmedString(asRecord(payload).systemName),
          index: buyIndex(),
          referenceSystems: [
            ...snap.activeDepots.map((d) => d.starSystem ?? ""),
            snap.liveDocked?.starSystem ?? "",
            snap.navContext.starSystem ?? "",
          ],
          constructionDepots: parseConstructionDepots(snap.activeDepots),
        });
      } catch (e) {
        return { ok: false as const, err: errMessage(e) };
      }
    },
  } satisfies Partial<ColonizeHandlers>;
}
