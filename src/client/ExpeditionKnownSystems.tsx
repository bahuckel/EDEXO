/**
 * The systems of a boxel somebody has been to, on the Expedition's boxel card: first the ones with bodies still to be
 * found, each with its count and a button to copy its name for the game's galaxy map.
 */
import { useState } from "react";
import type { KnownSystemDetailDTO, KnownSystemStateDTO } from "@shared/dto/expedition";
import { CopySystemButton } from "./CopySystemButton";
import { EXP_LIST } from "./ExpeditionDrawer";

const SHOWN = 12;

/** "8 of 12 bodies", "18 bodies known, no total reported", "no bodies on record", "all 12 bodies known". */
export function knownSystemWords(s: KnownSystemDetailDTO): string {
  const n = s.bodies ?? 0;
  const bodies = `${n} ${n === 1 ? "body" : "bodies"}`;
  if (s.state === "none") return "no bodies on record";
  if (s.state === "whole") return n === 1 ? "its one body known" : `all ${bodies} known`;
  if (s.of != null && s.of > n) return s.bodies == null ? `not all of its ${s.of} bodies` : `${n} of ${s.of} bodies`;
  return s.state === "open" ? `${bodies} known, a number is missing` : `${bodies} known, no total reported`;
}

export function ExpeditionKnownSystems({
  known,
  counts,
  openOnly,
}: {
  known: readonly KnownSystemDetailDTO[];
  counts?: Record<KnownSystemStateDTO, number>;
  /** The search left finished systems out: they are counted, not listed. */
  openOnly: boolean;
}) {
  const [all, setAll] = useState(false);
  const pool = openOnly ? known.filter((s) => s.state !== "whole") : known;
  const whole = counts?.whole ?? known.filter((s) => s.state === "whole").length;
  const total = counts ? counts.open + counts.none + counts.unsure + counts.whole : known.length;
  const left = total - whole;
  return (
    <div data-testid="g3d-expedition-known">
      <p className="g3d-menu__sub">
        {left
          ? `Known, not fully explored: ${left.toLocaleString("en-US")}${whole ? ` (${whole.toLocaleString("en-US")} more ${whole === 1 ? "is" : "are"} finished)` : ""}`
          : `Its ${total === 1 ? "one known system is" : `${total.toLocaleString("en-US")} known systems are`} fully explored`}
      </p>
      {pool.length ? (
        <ul className={`g3d-exp-names ${EXP_LIST} tw:[&_li]:text-xs tw:[&_li]:flex tw:[&_li]:items-center tw:[&_li]:gap-[6px]`}>
          {(all ? pool : pool.slice(0, SHOWN)).map((s) => (
            <li key={s.name}>
              {s.name} <CopySystemButton system={s.name} />
              <span className="dim">
                {knownSystemWords(s)}
                {s.yours ? " · you were here" : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {pool.length > SHOWN ? (
        <button type="button" className="btn-top-toggle" onClick={() => setAll((v) => !v)}>
          {all ? "Fewer" : `All ${pool.length.toLocaleString("en-US")}`}
        </button>
      ) : null}
    </div>
  );
}
