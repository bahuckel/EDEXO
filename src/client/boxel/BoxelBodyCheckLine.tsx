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
  return (
    <p
      className="boxel-order dim"
      title={
        "Every system you scanned whole: the bodies its address expects, and what the table would show for it unscanned " +
        "(planets or none by its main star, moved by the boxel's other known systems, never by itself), against its honk. " +
        "Off by: the mean miss a system; in brackets, too many (+) or too few (−) on average. One system can differ a lot " +
        "from the mean of systems like it, so a miss of several bodies a system is expected."
      }
    >
      Body counts against your scans:{" "}
      {shown.map((c, i) => {
        const b = byId.get(c.boxelId);
        return (
          <span key={c.boxelId}>
            {i ? " " : ""}
            <strong>
              off by {c.shown.miss.toFixed(1)} a system as shown, {c.dice.miss.toFixed(1)} by the dice alone
            </strong>{" "}
            ({signed(c.shown.bias)} / {signed(c.dice.bias)}) on {c.checked.toLocaleString("en-US")} system{c.checked === 1 ? "" : "s"}
            {b ? ` in ${b.boxel}` : ""}.
          </span>
        );
      })}
    </p>
  );
}
