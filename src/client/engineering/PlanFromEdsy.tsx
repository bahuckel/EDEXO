/**
 * Modules → "Plan from EDSY" (owner 2026-12-13: "now do the import from EDSY"): paste a build from EDSY (Export →
 * SLEF), see it beside the ship picked above (owner 2026-12-18: "build vs build comparison, same page": BuildCompare)
 * and what it takes, slot by slot, and put the open steps on the shopping list in one go (planImport.ts). The pasted
 * text is kept on this device until it is replaced.
 */
import { useEffect, useMemo, useState } from "react";
import type { EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { BuildCompare } from "./BuildCompare";
import type { EngData } from "./engData";
import { parseBuilds, planFits, planKey, planListItems, planSteps, type PlanBuild } from "./planImport";
import type { ListItem } from "./useEngineering";

const KEY = "edexo.engineering.edsyPlan";

const readKept = (): string => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};

export function PlanFromEdsy({
  data,
  ship,
  canSave,
  onAddMany,
  onShowList,
}: {
  data: EngData;
  ship: EngShip | null;
  canSave: boolean;
  onAddMany: (its: ListItem[], plan?: string) => void;
  onShowList: () => void;
}) {
  const [text, setText] = useState(readKept);
  const [builds, setBuilds] = useState<PlanBuild[]>([]);
  const [pick, setPick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);

  const read = async (t: string) => {
    setAdded(null);
    const r = await parseBuilds(t);
    setBuilds(r.builds);
    setPick(0);
    setError(r.error ?? null);
    try {
      if (r.builds.length) localStorage.setItem(KEY, t);
    } catch {
      /* storage off: the plan lasts until the view closes */
    }
  };
  // A plan pasted before comes back with the view.
  useEffect(() => {
    if (text.trim()) void read(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const build = builds[pick] ?? null;
  const steps = useMemo(() => (build ? planSteps(data, build, ship) : []), [data, build, ship]);
  const fits = useMemo(() => (build ? planFits(data, build, ship) : []), [data, build, ship]);
  const sameShip = !!build && !!ship && ship.type.toLowerCase() === build.ship;
  // Compared with a ship of its type, each item is that ship's module's line (owner 2026-12-15): beside "Add what is
  // left" a module is counted once. Against another type (or none) the items stand alone, as before.
  const items = useMemo(() => planListItems(data, steps, build ? planKey(build, builds) : undefined, sameShip ? ship : null), [data, steps, build, builds, sameShip, ship]);

  return (
    <div className="eng-plan">
      <p className="dim tiny">
        In EDSY, open the build, then <strong>Export</strong> (top right) → <strong>SLEF</strong> → copy, and paste it here. An EDSY link
        made by “Open in EDSY” or a journal Loadout works too. It is compared with the ship picked above.
      </p>
      <textarea
        className="eng-plan__paste"
        rows={4}
        spellCheck={false}
        placeholder='[{"header":{"appName":"EDSY",…},"data":{"Ship":"…","Modules":[…]}}]'
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="SLEF from EDSY"
      />
      <div className="eng-plan__bar">
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void read(text)}>
          Read the build
        </button>
        {builds.length > 1 ? (
          <label className="dim tiny">
            Build{" "}
            <select value={pick} onChange={(e) => setPick(Number(e.target.value))}>
              {builds.map((b, i) => (
                <option key={i} value={i}>
                  {shipTypeName(b.ship)}
                  {b.name ? ` “${b.name}”` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {error ? <span className="tiny eng-shipexport__err">{error}</span> : null}
      </div>
      {build ? (
        <>
          <h4 className="eng-h4">
            {shipTypeName(build.ship)}
            {build.name ? ` “${build.name}”` : ""} <span className="dim tiny">from {build.from}</span>
          </h4>
          {!ship ? (
            <p className="dim tiny">No ship picked: every grade is counted from the start.</p>
          ) : !sameShip ? (
            <p className="dim tiny">
              The ship picked above is a {shipTypeName(ship.type)}, not a {shipTypeName(build.ship)}: every grade is counted from the start. Pick a{" "}
              {shipTypeName(build.ship)} above to count from its modules.
            </p>
          ) : (
            <p className="dim tiny">Compared with {ship.name || shipTypeName(ship.type)}, as of its last Loadout.</p>
          )}
          <h4 className="eng-h4">Side by side</h4>
          <BuildCompare data={data} build={build} ship={ship} />
          <h4 className="eng-h4">What it takes</h4>
          {steps.length ? (
            <table className="eng-engs eng-plan__table">
              <thead>
                <tr>
                  <th>Module</th>
                  <th>Blueprint</th>
                  <th>Experimental</th>
                  <th>To do</th>
                </tr>
              </thead>
              <tbody>
                {steps.map((s) => (
                  <tr key={s.slot} className={s.done ? "is-done" : ""}>
                    <td>
                      {s.name}
                      {s.fitFirst && sameShip ? <span className="eng-badge is-mid">fit first</span> : null}
                    </td>
                    <td>
                      {s.blueprintName} G{s.to}
                      {!s.blueprint ? <span className="eng-badge is-mid">not in the data</span> : null}
                    </td>
                    <td className="dim">{s.effectName ?? ""}</td>
                    <td className="dim tiny">
                      {s.preOnly
                        ? "pre-engineered only (technology broker)"
                        : s.done
                          ? "done"
                          : [s.to > s.from ? `G${s.from + 1}–${s.to}` : s.rest ? `the rest of G${s.to}` : null, s.effectToDo ? "the effect" : null].filter(Boolean).join(" + ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="dim tiny">The build has no engineered modules.</p>
          )}
          {fits.length && sameShip ? (
            <p className="dim tiny">
              To fit (bought, not engineered): {fits.map((f) => f.name).join(", ")}.
            </p>
          ) : null}
          <div className="eng-plan__bar">
            <button
              type="button"
              className="ui-btn ui-btn--primary ui-btn--sm"
              disabled={!canSave || !items.length}
              onClick={() => {
                onAddMany(items, build ? planKey(build, builds) : undefined);
                setAdded(items.length);
              }}
            >
              {items.length ? `Add ${items.length} to the shopping list` : "Nothing left to engineer"}
            </button>
            {added != null ? (
              <span className="dim tiny" role="status">
                Added {added}; reading this build again replaces them.{" "}
                <button type="button" className="eng-link" onClick={onShowList}>
                  Open the shopping list
                </button>
              </span>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
