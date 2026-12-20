/**
 * Two ships of the same type side by side (owner 2026-12-20: "a compare option between two ships of the same type"):
 * the ship or saved build picked above against another owned ship or saved build of its type, with the same side by
 * side as a pasted build (BuildCompare: the numbers in sections, every slot, the differences marked).
 *
 * An EDSY build can be pasted right here too (owner 2026-12-20: "the shipyard ship to saved-to-list EDSY ship
 * comparison"): with nothing of the type saved yet the paste box is what opens, the build read is set beside the ship at
 * once, and "Save to my builds" puts it in the drop-down list (or as the ship's target), where it stays to compare again.
 */
import { useMemo, useState } from "react";
import type { EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { BuildCompare } from "./BuildCompare";
import type { EngData } from "./engData";
import { parseBuilds, planKey, type PlanBuild } from "./planImport";
import { buildAsShip, buildLabel, saveBuild, saveShipBuild, shipAsBuild, useSavedBuilds, type SavedBuild } from "./shipBuilds";

type Entry = { key: string; label: string; ship: EngShip; saved: SavedBuild | null };

const PASTE = "paste";

const shipLabel = (s: EngShip) => `${s.name || shipTypeName(s.type)}${s.name ? ` · ${s.typeName ?? shipTypeName(s.type)}` : ""}`;

export function CompareShips({ data, ships, left, leftSaved }: { data: EngData; ships: EngShip[]; left: EngShip; leftSaved: SavedBuild | null }) {
  const saved = useSavedBuilds();
  const type = left.type.toLowerCase();
  const entries: Entry[] = useMemo(
    () => [
      ...ships.filter((s) => s.modules && s.type.toLowerCase() === type && (leftSaved || s.id !== left.id)).map((s) => ({ key: `ship:${s.id}`, label: shipLabel(s), ship: s, saved: null })),
      ...saved.filter((b) => b.build.ship === type && b.id !== leftSaved?.id).map((b) => ({ key: `build:${b.id}`, label: buildLabel(b), ship: buildAsShip(b), saved: b })),
    ],
    [ships, saved, type, left.id, leftSaved],
  );
  const [pick, setPick] = useState<string | null>(null);
  // Nothing of the type to set beside it: the paste box (an EDSY build is the usual other side).
  const key = pick === PASTE || !entries.length ? PASTE : (entries.find((e) => e.key === pick) ?? entries[0]!).key;
  const right = entries.find((e) => e.key === key) ?? null;
  return (
    <div className="eng-compare">
      <div className="eng-plan__bar">
        <label className="eng-shippick">
          <span className="dim tiny">Compare with</span>
          <select value={key} onChange={(e) => setPick(e.target.value)}>
            {entries.map((e) => (
              <option key={e.key} value={e.key}>
                {e.label}
              </option>
            ))}
            <option value={PASTE}>Paste an EDSY build…</option>
          </select>
        </label>
      </div>
      {right ? (
        <BuildCompare
          data={data}
          ship={left}
          build={right.saved ? right.saved.build : shipAsBuild(right.ship)}
          labels={{
            left: leftSaved ? "Build" : "Ship",
            right: right.saved ? (leftSaved ? "Other" : "Build") : leftSaved ? "Ship" : "Other",
            leftNote: leftSaved ? `saved, from ${leftSaved.source}` : "its last Loadout",
            rightNote: right.saved ? `saved, from ${right.saved.source}` : "its last Loadout",
          }}
        />
      ) : (
        <PasteBeside data={data} left={left} leftSaved={leftSaved} hasOthers={entries.length > 0} onSaved={(id) => setPick(`build:${id}`)} />
      )}
    </div>
  );
}

/** Paste an EDSY build and see it beside the ship at once; saved, it joins the list above and stays picked. */
function PasteBeside({
  data,
  left,
  leftSaved,
  hasOthers,
  onSaved,
}: {
  data: EngData;
  left: EngShip;
  leftSaved: SavedBuild | null;
  hasOthers: boolean;
  onSaved: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [builds, setBuilds] = useState<PlanBuild[]>([]);
  const [at, setAt] = useState(0);
  const [readText, setReadText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const read = async () => {
    const r = await parseBuilds(text);
    setBuilds(r.builds);
    setAt(0);
    setReadText(text);
    setError(r.error ?? null);
  };
  const type = left.type.toLowerCase();
  const build = builds[at] ?? null;
  const fits = !!build && build.ship === type;
  const owned = !leftSaved && !!left.modules && left.id > 0;
  const save = (asTarget: boolean) => {
    if (!build || !fits) return;
    const keep = { text: readText, pick: at, build, planKey: planKey(build, builds) };
    onSaved(asTarget && owned ? saveShipBuild(left.id, keep) : saveBuild({ ...keep, source: build.from || "EDSY" }));
  };
  return (
    <div className="eng-plan">
      <p className="dim tiny">
        {hasOthers ? "" : `Nothing else of the ${shipTypeName(type)} is saved yet. `}In EDSY, open the build, then <strong>Export</strong> (top right) →{" "}
        <strong>SLEF</strong> → copy, and paste it here. An EDSY link made by “Open in EDSY” or a journal Loadout works too.
      </p>
      <textarea
        className="eng-plan__paste"
        rows={4}
        spellCheck={false}
        placeholder='[{"header":{"appName":"EDSY",…},"data":{"Ship":"…","Modules":[…]}}]'
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="SLEF from EDSY to compare with"
      />
      <div className="eng-plan__bar">
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={!text.trim()} onClick={() => void read()}>
          Read the build
        </button>
        {builds.length > 1 ? (
          <label className="dim tiny">
            Build{" "}
            <select value={at} onChange={(e) => setAt(Number(e.target.value))}>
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
      {build && !fits ? (
        <p className="tiny eng-shipexport__err" role="status">
          That build is a {shipTypeName(build.ship)}: it is compared with a {shipTypeName(build.ship)}. Pick one in the drop-down above, or paste a{" "}
          {shipTypeName(type)}.
        </p>
      ) : null}
      {build && fits ? (
        <>
          <div className="eng-plan__save">
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" title="Into the ship drop-down, under Saved builds, and kept here to compare" onClick={() => save(false)}>
              Save to my builds
            </button>
            {owned ? (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                title={`Saved, and ${left.name || shipTypeName(left.type)}'s page counts what is left to reach it`}
                onClick={() => save(true)}
              >
                Save as target for {left.name || shipTypeName(left.type)}
              </button>
            ) : null}
          </div>
          <BuildCompare
            data={data}
            ship={left}
            build={build}
            labels={{
              left: leftSaved ? "Build" : "Ship",
              right: "EDSY",
              leftNote: leftSaved ? `saved, from ${leftSaved.source}` : "its last Loadout",
              rightNote: "pasted, not saved yet",
            }}
          />
        </>
      ) : null}
    </div>
  );
}
