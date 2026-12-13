/**
 * EDSY's import link for a ship (shared/shipExport.ts has the why): `https://edsy.org/#/I=` and the `Loadout` event,
 * gzipped and base64url-encoded with "=" written %3D, as EDMarketConnector builds it (plugins/common_coreutils.py
 * shipyard_url_common) and EDSY reads it (edsy.js importData: URI-decoded, base64, inflated, then a journal event or
 * SLEF). The link runs to 2,500-4,000 characters with engineering, past the 2,081 Electron allows shell.openExternal
 * on Windows, so the app opens a short local link instead (/api/engineering/ship-link) that answers with a redirect.
 */
import { gzipSync } from "node:zlib";

export const EDSY_IMPORT = "https://edsy.org/#/I=";

export function edsyImportUrl(loadout: Record<string, unknown>): string {
  const b64 = gzipSync(Buffer.from(JSON.stringify(loadout), "utf8")).toString("base64url");
  // base64url leaves the padding out; EDSY pads by itself (b64Decode). Written as EDMC does, padded and %3D.
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  return EDSY_IMPORT + (b64 + pad).replace(/=/g, "%3D");
}
