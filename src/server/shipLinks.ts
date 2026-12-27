/**
 * The outfitting sites' import links for a ship (shared/shipExport.ts has the why): the `Loadout` event, gzipped and
 * base64url-encoded with "=" written %3D, as EDMarketConnector builds them (plugins/common_coreutils.py
 * shipyard_url_common). EDSY reads `https://edsy.org/#/I=` (edsy.js importData: URI-decoded, base64, inflated, then a
 * journal event or SLEF), Coriolis `https://coriolis.io/import?data=` (Coriolis.jsx _importBuild, the same way).
 *
 * A link runs to 2,500-4,000 characters with engineering, past the 2,081 Electron allows shell.openExternal on Windows,
 * so the app opens a short local link instead (/api/engineering/ship-link) that answers with a redirect.
 */
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

type Loadout = Record<string, unknown>;

export const EDSY_IMPORT = "https://edsy.org/#/I=";
export const CORIOLIS_IMPORT = "https://coriolis.io/import?data=";

function packed(loadout: Loadout): string {
  const b64 = gzipSync(Buffer.from(JSON.stringify(loadout), "utf8")).toString("base64url");
  // base64url leaves the padding out; both sites do without it. Written as EDMC does, padded and %3D.
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  return (b64 + pad).replace(/=/g, "%3D");
}

export const edsyImportUrl = (loadout: Loadout): string => EDSY_IMPORT + packed(loadout);
export const coriolisImportUrl = (loadout: Loadout): string => CORIOLIS_IMPORT + packed(loadout);

/** The import link of the site asked for: "coriolis", else EDSY. */
export const importUrl = (site: unknown, loadout: Loadout): string => (site === "coriolis" ? coriolisImportUrl : edsyImportUrl)(loadout);

/** How many builds' links work at a time; a build shown again has its link again. */
const KEPT_BUILDS = 50;

/**
 * The saved builds shown lately, by the id in their short link: they are kept in the browser, so the server knows one
 * only once the page has sent it.
 */
export function keptBuilds(): { keep: (loadout: Loadout) => string; get: (id: unknown) => Loadout | null } {
  const kept = new Map<string, Loadout>();
  return {
    keep: (loadout) => {
      const id = createHash("sha256").update(JSON.stringify(loadout)).digest("base64url").slice(0, 16);
      kept.delete(id); // the newest last
      kept.set(id, loadout);
      for (const old of kept.keys()) {
        if (kept.size <= KEPT_BUILDS) break;
        kept.delete(old);
      }
      return id;
    },
    get: (id) => (typeof id === "string" ? (kept.get(id) ?? null) : null),
  };
}
