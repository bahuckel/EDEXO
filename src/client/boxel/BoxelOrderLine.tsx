import type { SavedBoxelDTO } from "@shared/boxel";

/**
 * A boxel flown in the shortest order (owner, 2026-11-04; shared/boxelOrder.ts): what it saves against flying by
 * number, and how many still lack a position. The stops themselves are the table's rows, in that order (owner,
 * 2026-12-04: "instead of printing the order under the filter, it should restructure the systems below";
 * boxelColumns.tsx). A position worked out from the system's address (shared/stellarPlacement.ts) is marked as
 * predicted, with how often such a prediction is exact (owner, 2026-11-24: "show threshold and mark predicted"). That
 * share is high once a real position has told the boxel's kind, and lower while the kind is a guess (2026-11-25).
 * One short line, the how on hover (owner 2026-12-05: "needs to go or be A LOT shorter").
 * `b` is the table's own copy of the boxel: the list's is ahead of the stops while a change is on its way.
 */
export function BoxelOrderLine({ b }: { b: SavedBoxelDTO }) {
  const order = b.order ?? [];
  if (!order.length) return null;
  const placed = Math.min(b.placed ?? 0, order.length);
  const unplaced = order.length - placed;
  const suffix = b.prefix.slice(b.prefix.lastIndexOf(" ") + 1);
  const howToPlace =
    "Plot route to them in the galaxy map (Set target alone gives no position), or Look up the boxel on Spansh.";
  if (!placed)
    return (
      <p className="boxel-order dim" title={`No system left here has a position yet, so they go by number. ${howToPlace}`}>
        Shortest order: no positions yet, by number.
      </p>
    );
  const fmt = (n: number) => n.toLocaleString("en-US");
  const exact = b.predictedExact != null ? Math.round(b.predictedExact * 100) : null;
  let predicted: string | null = null;
  let predictedHow = "";
  if (b.predicted && exact != null) {
    const kind = suffix.replace(/\d+-?$/, "");
    if (b.predictedChecked) {
      predicted = `${fmt(b.predicted)} ≈ predicted, ${exact} % exact`;
      predictedHow = `The boxel's kind was read from ${fmt(b.predictedChecked)} real ${b.predictedChecked === 1 ? "position" : "positions"}: such predictions are exact for ${exact} % of systems.`;
    } else if (b.predictedExact! >= 0.98) {
      predicted = `${fmt(b.predicted)} ≈ predicted, ${exact} % exact`;
      predictedHow = `Such predictions are exact for ${exact} % of systems.`;
    } else if (b.predictedNeighbours) {
      predicted = `${fmt(b.predicted)} ≈ predicted, about ${exact} % exact (kind from nearby boxels)`;
      predictedHow = `No real position in this boxel is known yet, so its kind is taken from ${fmt(b.predictedNeighbours)} ${b.predictedNeighbours === 1 ? "boxel" : "boxels"} of its sector you have flown or plotted (neighbouring boxels share it): exact for about ${exact} % of systems.`;
    } else {
      predicted = `${fmt(b.predicted)} ≈ predicted, about ${exact} % exact (kind guessed)`;
      predictedHow = `No real position in this boxel is known yet, so its kind is a guess: exact for about ${exact} % of systems in a mass code ${kind} boxel ${kind === "h" ? "at this height, elsewhere in it for the rest" : "this crowded, about half the boxel off for the rest"}.`;
    }
    predictedHow = `${fmt(b.predicted)} of the ${fmt(placed)} positions ${b.predicted === 1 ? "is" : "are"} predicted from the system's address (≈). ${predictedHow} Flying into the boxel or plotting a route to one of its systems settles the kind; a plotted route or a Spansh look-up replaces a prediction.`;
  }
  const title = [
    `The table lists what is left in the shortest order from you, each stop with its light years from the one before${unplaced ? `, then ${suffix}${order[placed]!.n} onward by number` : ""}.`,
    placed > 1 && b.orderLy != null && b.numericLy != null
      ? `${fmt(b.orderLy)} ly for the ${fmt(placed)} with a position; by number ${fmt(b.numericLy)} ly.`
      : "",
    predictedHow,
    unplaced ? `${fmt(unplaced)} without a position follow by number: ${howToPlace}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <p className="boxel-order" title={title}>
      <span className="dim">Shortest order: </span>
      {placed > 1 && b.orderLy != null && b.numericLy != null ? (
        <>
          <strong>{fmt(b.orderLy)} ly</strong>
          <span className="dim"> (by number {fmt(b.numericLy)})</span>
        </>
      ) : (
        "from you"
      )}
      {predicted ? <span className="dim"> · {predicted}</span> : null}
      {unplaced ? <span className="dim"> · {fmt(unplaced)} by number, no position</span> : null}
    </p>
  );
}
