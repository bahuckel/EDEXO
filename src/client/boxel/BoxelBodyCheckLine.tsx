import type { BoxelBodyCheckDTO, SavedBoxelDTO } from "@shared/boxel";

/**
 * The body count predictions checked against your own scans (docs/plan-1.4.5.md §1, owner 2026-12-04: "a tracker about
 * how system body count is predicted by procgen vs reality"): per ticked boxel, how far the bodies its systems' dice
 * expect were from the honks of the systems you scanned whole, and how far what the table shows was (planets or none by
 * the main star, sharpened by the boxel's other systems, never by the system itself).
 */
export function BoxelBodyCheckLine({
  checks,
  byId,
}: {
  checks: readonly BoxelBodyCheckDTO[];
  byId: ReadonlyMap<string, SavedBoxelDTO>;
}) {
  const shown = checks.filter((c) => c.checked > 0);
  if (!shown.length) return null;
  const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : "±"}${Math.abs(x).toFixed(1)}`;
  const fmt = (n: number) => n.toLocaleString("en-US");
  const detail = shown
    .map((c) => {
      const b = byId.get(c.boxelId);
      return `${b ? `${b.boxel}: ` : ""}off by ${c.shown.miss.toFixed(1)} bodies a system as shown (${signed(c.shown.bias)}), ${c.dice.miss.toFixed(1)} by the dice alone (${signed(c.dice.bias)}), on ${fmt(c.checked)} system${c.checked === 1 ? "" : "s"}.`;
    })
    .join(" ");
  // One short line, the how on hover (owner 2026-12-05: "needs to go or be A LOT shorter").
  return (
    <p
      className="boxel-order dim"
      title={
        "Every system you scanned whole: the bodies its address expects, and what the table would show for it unscanned " +
        "(planets or none by its main star, moved by the boxel's other known systems, never by itself), against its honk. " +
        "Off by: the mean miss a system; in brackets, too many (+) or too few (−) on average. One system can differ a lot " +
        `from the mean of systems like it, so a miss of several bodies a system is expected. ${detail}`
      }
    >
      Bodies vs your scans:{" "}
      {shown.map((c, i) => {
        const b = byId.get(c.boxelId);
        return (
          <span key={c.boxelId}>
            {i ? " · " : ""}
            off <strong>{c.shown.miss.toFixed(1)}</strong> a system (dice {c.dice.miss.toFixed(1)}), {fmt(c.checked)}
            {b ? ` in ${b.boxel}` : ""}
          </span>
        );
      })}
    </p>
  );
}
