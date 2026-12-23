/** The notice of a gas giant the game drew green (giantScans.ts); "(d3d11)" tells it from a journal find. */
import { createHash } from "node:crypto";
import type { NoticeDTO } from "../shared/notices.js";
import { bodyKey } from "../shared/bodyKey.js";
import type { GreenPicture } from "./giantScans.js";
import { shortBodyName } from "./noticesCore.js";

/** `Some System AB-C d1-2 3` in its system is "Body 3"; a named body keeps its name. */
function label(b: { bodyName: string; starSystem: string }): string {
  const short = shortBodyName(b.bodyName, b.starSystem);
  return short === b.bodyName.trim() ? short : `Body ${short}`;
}

export function greenPictureNotice(g: GreenPicture): NoticeDTO {
  const base = { at: g.at, kind: "notable" as const };
  const [one, ...others] = g.bodies;
  if (!one) {
    const picture = createHash("sha1").update(JSON.stringify(g.colours)).digest("hex").slice(0, 12);
    return {
      ...base,
      id: `ggg-d3d11:picture:${picture}`,
      title: "Green Gas Giant (d3d11), body not known",
      text: "The game drew a gas giant green that is not among your scans. Scan the gas giants here, or those of the system whose map you opened, and see which one it is.",
      system: "",
      systemAddress: null,
      body: null,
      bodyKey: null,
    };
  }
  const where = { system: one.starSystem, systemAddress: one.systemAddress };
  if (others.length) {
    const names = g.bodies.map(label).join(" or ");
    return {
      ...base,
      ...where,
      id: `ggg-d3d11:${g.bodies.map((b) => bodyKey(b.systemAddress, b.bodyId)).sort().join("|")}`,
      title: `${names} - Green Gas Giant (d3d11)`,
      text: `${names} in ${one.starSystem}: the game drew one of them green. They spin and flatten alike, so its picture fits each.`,
      body: null,
      bodyKey: null,
    };
  }
  return {
    ...base,
    ...where,
    id: `ggg-d3d11:${bodyKey(one.systemAddress, one.bodyId)}`,
    title: `${label(one)} - Green Gas Giant (d3d11)`,
    text: `${one.bodyName}: the game drew it green.`,
    body: shortBodyName(one.bodyName, one.starSystem),
    bodyKey: bodyKey(one.systemAddress, one.bodyId),
  };
}
