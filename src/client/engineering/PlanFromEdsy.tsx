/**
 * Modules → "Plan from EDSY" (owner 2026-12-13: "now do the import from EDSY"): paste a build from EDSY (Export →
 * SLEF), see it beside the ship picked above (owner 2026-12-18: "build vs build comparison, same page": BuildCompare)
 * and what it takes, slot by slot, and put the open steps on the shopping list in one go (planImport.ts).
 *
 * "Save this build for <ship>" keeps a build read here for the ship picked, on this device, when it is that ship's type
 * (shipBuilds.ts; Nimblor via the owner 2026-12-19: one build per ship, so another ship picked brings its own; owner:
 * refuse other ship types; 2026-12-20: a Save button, not kept on reading). The ship page then counts what is left
 * against it (buildTemplate.ts).
 */
import { useEffect, useMemo, useState } from "react";
import type { EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { BuildCompare } from "./BuildCompare";
import type { EngData } from "./engData";
import { parseBuilds, planFits, planKey, planListItems, planSteps, type PlanBuild } from "./planImport";
import type { ListItem } from "./useEngineering";
import { legacyPaste, removeShipBuild, saveBuild, saveShipBuild, shipBuild, useSavedBuilds, useShipBuild } from "./shipBuilds";

const shipLabel = (ship: EngShip) => ship.name || shipTypeName(ship.type);

export function PlanFromEdsy({
  data,
  ship,
  canSave,
  onAddMany,
  onShowList,
  onPickBuild = () => {},
}: {
  data: EngData;
  ship: EngShip | null;
  canSave: boolean;
  onAddMany: (its: ListItem[], plan?: string) => void;
  onShowList: () => void;
  /** Shows a saved build in the ship drop-down. */
  onPickBuild?: (id: string) => void;
}) {
  // The build kept for this ship (the view is keyed by the ship: another ship opens with its own); a ship with none
  // starts from the one paste 1.4.8 kept for every ship.
  const kept = useShipBuild(ship?.id ?? null);
  const [text, setText] = useState(() => shipBuild(ship?.id ?? null)?.text ?? legacyPaste());
  const [builds, setBuilds] = useState<PlanBuild[]>([]);
  const [pick, setPick] = useState(() => shipBuild(ship?.id ?? null)?.pick ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  // The text the builds shown were read from (the box may have been edited since).
  const [readText, setReadText] = useState("");

  const library = useSavedBuilds();
  /** Saves the build shown to the library (owner 2026-12-20), or as the picked ship's target: only for its own type. */
  const save = (asTarget: boolean) => {
    const b = builds[pick];
    if (!b) return;
    if (asTarget) {
      if (!ship?.modules || ship.type.toLowerCase() !== b.ship) return;
      saveShipBuild(ship.id, { text: readText, pick, build: b, planKey: planKey(b, builds) });
    } else saveBuild({ text: readText, pick, build: b, planKey: planKey(b, builds), source: b.from || "EDSY" });
  };
  const read = async (t: string, at = 0) => {
    setAdded(null);
    const r = await parseBuilds(t);
    const i = at < r.builds.length ? at : 0;
    setBuilds(r.builds);
    setPick(i);
    setReadText(t);
    setError(r.error ?? null);
  };
  // A build kept or pasted before comes back with the view.
  useEffect(() => {
    if (text.trim()) void read(text, pick);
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
            <select
              value={pick}
              onChange={(e) => setPick(Number(e.target.value))}
            >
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
          <div className="eng-plan__save">
            {(() => {
              // Saved already: the library entry with this paste and pick.
              const inLib = library.find((x) => x.text === readText && x.pick === pick && x.source === (build.from || "EDSY")) ?? null;
              const isTarget = !!(ship && kept && kept.text === readText && kept.pick === pick);
              return (
                <>
                  {inLib ? (
                    <span className="tiny" role="status">
                      <span className="eng-plan__saved">✓ Saved</span> as “{shipTypeName(build.ship)} ({build.name || "unnamed"}) - {inLib.source}”{" "}
                      <button type="button" className="eng-link" onClick={() => onPickBuild(inLib.id)}>
                        show it
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" title="Into the ship drop-down, under Saved builds" onClick={() => save(false)}>
                      Save to my builds
                    </button>
                  )}
                  {!ship ? null : isTarget ? (
                    <span className="tiny" role="status">
                      <span className="eng-plan__saved">✓ Target for {shipLabel(ship)}</span>: its ship page counts what is left for this build.{" "}
                      <button type="button" className="eng-link" title="No target for this ship (the build stays saved)" onClick={() => removeShipBuild(ship.id)}>
                        No target
                      </button>
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ui-btn ui-btn--primary ui-btn--sm"
                        disabled={!sameShip || !ship.modules}
                        title={!sameShip ? `A ${shipTypeName(build.ship)} build is a target only for a ${shipTypeName(build.ship)}` : undefined}
                        onClick={() => save(true)}
                      >
                        Save as target for {shipLabel(ship)}
                      </button>
                      {!sameShip ? (
                        <span className="tiny eng-plan__refused" role="status">
                          Not for this ship: {shipLabel(ship)} is a {shipTypeName(ship.type)}, the build a {shipTypeName(build.ship)}. Its grades are counted from
                          the start here; pick a {shipTypeName(build.ship)} above to make it that one&apos;s target.
                        </span>
                      ) : !ship.modules ? (
                        <span className="dim tiny">Board it once to give it a target: its modules are not known yet.</span>
                      ) : (
                        <span className="dim tiny">{kept ? "Replaces its target. " : ""}Its ship page then counts what is left for this build.</span>
                      )}
                    </>
                  )}
                </>
              );
            })()}
          </div>
          {!ship ? <p className="dim tiny">No ship picked: every grade is counted from the start.</p> : null}
          {ship ? (
            <>
              <h4 className="eng-h4">Side by side</h4>
              <BuildCompare data={data} build={build} ship={ship} />
            </>
          ) : null}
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
