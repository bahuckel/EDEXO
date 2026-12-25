import type { BoxelStarCheckDTO, SavedBoxelDTO } from "@shared/boxel";
import { predictedStarLabel, scannedStarText } from "./boxelLabels";

/** How many misses are spelled out per boxel (on hover); the rest are counted. */
const SHOWN = 5;

/**
 * The star predictions checked against your own scans: per ticked boxel, how many of the arrival stars you scanned
 * would have been predicted right from everything else known of that boxel. One short line, the misses and the how on
 * hover.
 */
export function BoxelStarCheckLine({
  checks,
  byId,
}: {
  checks: readonly BoxelStarCheckDTO[];
  byId: ReadonlyMap<string, SavedBoxelDTO>;
}) {
  const shown = checks.filter((c) => c.checked > 0);
  if (!shown.length) return null;
  const fmt = (n: number) => n.toLocaleString("en-US");
  const misses = shown
    .map((c) => {
      if (!c.misses.length) return "";
      const b = byId.get(c.boxelId);
      const suffix = b ? b.prefix.slice(b.prefix.lastIndexOf(" ") + 1) : "";
      const listed = c.misses
        .slice(0, SHOWN)
        .map((m) => `${suffix}${m.n}: predicted ${predictedStarLabel(m.predicted).text}, found ${scannedStarText(m.real)}`)
        .join("; ");
      return `${listed}${c.misses.length > SHOWN ? `; ${fmt(c.misses.length - SHOWN)} more` : ""}.`;
    })
    .filter(Boolean);
  const title = [
    "Each star you scanned is predicted from everything else known of its boxel, never from its own scan, and compared with what you found.",
    misses.length ? `Missed: ${misses.join(" ")}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <p className="boxel-order dim" title={title}>
      Stars vs your scans:{" "}
      {shown.map((c, i) => {
        const b = byId.get(c.boxelId);
        return (
          <span key={c.boxelId}>
            {i ? " · " : ""}
            <strong>
              {fmt(c.right)}/{fmt(c.checked)}
            </strong>
            {b ? ` ${b.boxel}` : ""}
          </span>
        );
      })}
    </p>
  );
}
