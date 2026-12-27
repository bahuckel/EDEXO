import type { ReactNode } from "react";
import { shipTypeName } from "@shared/shipNames";
import type { PlanBuild } from "./planImport";

/** Where to get a build, for the line above the box. */
export const EDSY_EXPORT = (
  <>
    In EDSY, open the build, then <strong>Export</strong> (top right) → <strong>SLEF</strong> → copy, and paste it here. An EDSY link
    made by “Open in EDSY”, Coriolis&apos;s SLEF export or a journal Loadout works too.
  </>
);

/** The box a build is pasted into: its button, the pick when the paste holds several, and what went wrong. */
export function PasteBuild({
  hint,
  label,
  text,
  onText,
  onRead,
  disabled,
  builds,
  pick,
  onPick,
  error,
}: {
  hint: ReactNode;
  label: string;
  text: string;
  onText: (text: string) => void;
  onRead: () => void;
  disabled?: boolean;
  builds: readonly PlanBuild[];
  pick: number;
  onPick: (i: number) => void;
  error: string | null;
}) {
  return (
    <>
      <p className="dim tiny">{hint}</p>
      <textarea
        className="eng-plan__paste"
        rows={4}
        spellCheck={false}
        placeholder='[{"header":{"appName":"EDSY",…},"data":{"Ship":"…","Modules":[…]}}]'
        value={text}
        onChange={(e) => onText(e.target.value)}
        aria-label={label}
      />
      <div className="eng-plan__bar">
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={disabled} onClick={onRead}>
          Read the build
        </button>
        {builds.length > 1 ? (
          <label className="dim tiny">
            Build{" "}
            <select value={pick} onChange={(e) => onPick(Number(e.target.value))}>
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
    </>
  );
}
