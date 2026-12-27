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
import type { EngCarrierKind, EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { BuildCompare } from "./BuildCompare";
import type { EngData } from "./engData";
import { parseBuilds, planKey, type PlanBuild } from "./planImport";
import { buildAsShip, buildLabel, saveBuild, saveShipBuild, shipAsBuild, sideNote, useSavedBuilds, type SavedBuild } from "./shipBuilds";
import { shipOption, shipWords } from "./listLines";
import { EDSY_EXPORT, PasteBuild } from "./PasteBuild";
import { isStr, usePersistedState } from "../usePersistedState";

/** A ship or saved build to set beside the left one, with its build made once (BuildCompare keys its work on it). */
type Entry = { key: string; label: string; ship: EngShip; saved: SavedBuild | null; build: PlanBuild };

const PASTE = "paste";

/** What each ship (or saved build) was last compared with, by the keys of `Entry`. */
type Picks = Record<string, string>;
const isPicks = (v: unknown): v is Picks => !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(isStr);

export function CompareShips({
  data,
  ships,
  stored,
  left,
  leftSaved,
}: {
  data: EngData;
  ships: EngShip[];
  stored: (s: EngShip) => EngCarrierKind | null;
  left: EngShip;
  leftSaved: SavedBuild | null;
}) {
  const saved = useSavedBuilds();
  const type = left.type.toLowerCase();
  const entries: Entry[] = useMemo(
    () => [
      ...ships.filter((s) => s.modules && s.type.toLowerCase() === type && (leftSaved || s.id !== left.id)).map((s) => ({ key: `ship:${s.id}`, label: shipOption(s, stored(s)), ship: s, saved: null, build: shipAsBuild(s) })),
      ...saved.filter((b) => b.build.ship === type && b.id !== leftSaved?.id).map((b) => ({ key: `build:${b.id}`, label: buildLabel(b), ship: buildAsShip(b), saved: b, build: b.build })),
    ],
    [ships, stored, saved, type, left.id, leftSaved],
  );
  // Kept for each ship: one pick for all of them was lost as soon as another ship was compared.
  const leftKey = leftSaved ? `build:${leftSaved.id}` : `ship:${left.id}`;
  const [picks, setPicks] = usePersistedState<Picks>("engineering.compareWith", {}, isPicks);
  // The ship the paste box was opened for; not remembered, as what is typed into it is not.
  const [pasteFor, setPasteFor] = useState<string | null>(null);
  const setPick = (k: string) => {
    setPasteFor(k === PASTE ? leftKey : null);
    if (k !== PASTE) setPicks((p) => ({ ...p, [leftKey]: k }));
  };
  // Nothing of the type to set beside it: the paste box (an EDSY build is the usual other side).
  const key = pasteFor === leftKey || !entries.length ? PASTE : (entries.find((e) => e.key === picks[leftKey]) ?? entries[0]!).key;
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
          build={right.build}
          labels={{
            left: leftSaved ? "Build" : "Ship",
            right: right.saved ? (leftSaved ? "Other" : "Build") : leftSaved ? "Ship" : "Other",
            leftNote: sideNote(leftSaved),
            rightNote: sideNote(right.saved),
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
  const owned = !leftSaved && !!left.modules && left.id >= 0;
  const save = (asTarget: boolean) => {
    if (!build || !fits) return;
    const keep = { text: readText, pick: at, build, planKey: planKey(build, builds) };
    onSaved(asTarget && owned ? saveShipBuild(left.id, keep) : saveBuild({ ...keep, source: build.from || "EDSY" }));
  };
  return (
    <div className="eng-plan">
      <PasteBuild
        hint={
          <>
            {hasOthers ? "" : `Nothing else of the ${shipTypeName(type)} is saved yet. `}
            {EDSY_EXPORT}
          </>
        }
        label="SLEF from EDSY to compare with"
        text={text}
        onText={setText}
        onRead={() => void read()}
        disabled={!text.trim()}
        builds={builds}
        pick={at}
        onPick={setAt}
        error={error}
      />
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
                title={`Saved, and ${shipWords(left)}'s page counts what is left to reach it`}
                onClick={() => save(true)}
              >
                Save as target for {shipWords(left)}
              </button>
            ) : null}
          </div>
          <BuildCompare
            data={data}
            ship={left}
            build={build}
            labels={{
              left: leftSaved ? "Build" : "Ship",
              right: build.from === "EDSY link" ? "EDSY" : build.from,
              leftNote: leftSaved ? `saved, from ${leftSaved.source}` : "its last Loadout",
              rightNote: "pasted, not saved yet",
            }}
          />
        </>
      ) : null}
    </div>
  );
}
