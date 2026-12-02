/**
 * The words for a system placed from its name (owner 2026-12-01, docs/plan-01122026-queue.md item 5;
 * server/systemFromName.ts): the galaxy map's find box, the Expedition and Neutron drawers.
 */
import type { GalaxyFindDTO } from "./dto/galaxy.js";

type FromName = NonNullable<GalaxyFindDTO["systems"][number]["fromName"]>;

export const FROM_NAME_SHORT = "≈ from its name";

export function fromNameTitle(f: FromName): string {
  if (f.how === "seen") return "Placed from its name: a plotted route or a Spansh look-up of its boxel has its position.";
  if (f.how === "predicted")
    return (
      "Placed from its name: nothing records this system, so its address gives its position" +
      (f.exact != null ? ` (exact for about ${Math.round(f.exact * 100)} % of such systems, a spot nearby otherwise).` : ".")
    );
  return `Placed from its name: nothing records this system and its boxel's layout is not known, so this is the boxel's centre (up to ${f.withinLy} ly off).`;
}
