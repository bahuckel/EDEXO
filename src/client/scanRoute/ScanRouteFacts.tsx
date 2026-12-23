/** A body as the route values it: over the view while hovered, and on top of its details once clicked. */
import type { ScanRouteBodyDTO } from "@shared/dto/routeSystem.js";
import { fmtCrShort } from "@shared/format";

export function ScanRouteFacts({
  body,
  values = true,
}: {
  body: ScanRouteBodyDTO;
  /** Its scan and map values: off on top of the details, which say them. */
  values?: boolean;
}) {
  const facts = [
    ...(values ? [`Scan ${fmtCrShort(body.fssCr)}`] : []),
    ...(values && body.dssCr != null ? [`Mapped ${fmtCrShort(body.dssCr)}`] : []),
    ...(body.mapped ? ["mapped"] : []),
    ...(body.bioSignals ? [`${body.bioSignals} bio${body.bioCr != null ? ` ${fmtCrShort(body.bioCr)}` : ""}`] : []),
    ...(body.codexNew ? [`CODEX ×${body.codexNew}${body.codexFirst ? " (first)" : ""}`] : []),
    ...(body.others ? ["not scanned by you"] : []),
  ];
  return (
    <>
      <strong>{body.short}</strong> {body.tag ?? body.cls}
      {facts.length ? <br /> : null}
      {facts.join(" · ")}
    </>
  );
}
