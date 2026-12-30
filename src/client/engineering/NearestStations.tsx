/** The nearest material traders or technology brokers of a kind, from where the commander is (/api/engineering/nearest). */
import { useEffect, useState } from "react";
import { CopySystemButton } from "../CopySystemButton";
import { DeployingBadge } from "../ui/DeployingBadge";
import { fmtLy } from "./engData";
import { posKey, type Pos } from "./MaterialBodies";

export interface StationRow {
  name: string;
  system: string;
  pad: "S" | "M" | "L" | null;
  ls: number | null;
  kind: string | null;
  kindConfirmed: boolean;
  distanceLy: number;
  state: string | null;
  deployingUntil?: string | null;
}

/** How a station is doing: new and still in deployment, or damaged. */
export function StateBadge({ r }: { r: StationRow }) {
  if (r.deployingUntil) return <DeployingBadge until={r.deployingUntil} />;
  return r.state ? <span className="eng-badge is-mid" title="Its services may be down">{STATE[r.state] ?? r.state}</span> : null;
}
const STATE: Record<string, string> = { DamagedHuman: "damaged", UnderRepairs: "under repair", UnderAttack: "under attack" };

/**
 * The nearest stations of a kind from where the commander is; asked again when the kind, pad or count changes, and
 * after a jump (`pos`, the position the tab has: the server answers from the same one; Fable review 2026-12-15 G4: a
 * trader 11,057 ly away stood beside engineer distances that had moved).
 */
export function useNearest(what: "trader" | "broker", kind: string, limit = 5, pad: "" | "M" | "L" = "", pos: Pos = null): { rows: StationRow[] | null; error: string | null } {
  const [rows, setRows] = useState<StationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const at = posKey(pos);
  useEffect(() => {
    let alive = true;
    setRows(null);
    setError(null);
    const p = new URLSearchParams({ what, kind, limit: String(limit) });
    if (pad) p.set("pad", pad);
    fetch(`/api/engineering/nearest?${p}`)
      .then(async (r) => {
        const j = (await r.json()) as { stations?: StationRow[]; error?: string };
        if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
        return j.stations ?? [];
      })
      .then((s) => alive && setRows(s))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [what, kind, pad, limit, at]);
  return { rows, error };
}

export function NearestStations({ what, kind, title, limit = 5, pos = null }: { what: "trader" | "broker"; kind: string; title: string; limit?: number; pos?: Pos }) {
  const [pad, setPad] = useState<"" | "M" | "L">("");
  const { rows, error } = useNearest(what, kind, limit, pad, pos);
  return (
    <div className="eng-nearest">
      <div className="eng-nearest__head">
        <h4 className="eng-h4">{title}</h4>
        <label className="dim tiny">
          Pad{" "}
          <select value={pad} onChange={(e) => setPad(e.target.value as "" | "M" | "L")}>
            <option value="">any</option>
            <option value="M">M or L</option>
            <option value="L">L</option>
          </select>
        </label>
      </div>
      {error ? (
        <p className="dim tiny">{error}</p>
      ) : !rows ? (
        <p className="dim tiny">Looking…</p>
      ) : !rows.length ? (
        <p className="dim tiny">None found.</p>
      ) : (
        <table className="eng-engs">
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.system}|${r.name}`}>
                <td>
                  {r.name}
                  <StateBadge r={r} />
                </td>
                <td className="dim">
                  {r.system} <CopySystemButton system={r.system} />
                </td>
                <td className="dim">{r.pad ? `pad ${r.pad}` : ""}</td>
                <td className="dim" title={r.kindConfirmed ? "Your own trade or unlock there named it" : "By the station's economy"}>
                  {r.kind}
                  {r.kindConfirmed ? " ✓" : ""}
                </td>
                <td className="eng-num">{fmtLy(r.distanceLy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
