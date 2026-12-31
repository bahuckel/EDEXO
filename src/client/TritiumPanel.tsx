/**
 * Find Tritium (R4, owner 2026-10-23): the nearest rings with Tritium hotspots and the nearest stations and carriers
 * selling it, ten of each. The third tab of Carriers & Stations and of the galaxy map's drawer. Asked on a press, two
 * small Spansh searches (server/tritiumSearch.ts), from the map's picked system or else the ship.
 */
import { useState } from "react";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { lyFrom, useCommanderPosition } from "./commanderPosition";
import { useTabInFront } from "./tabs/TabHost";
import { LoadingNote } from "./ui/Loading";
import { fmtLyAway } from "@shared/format";
import { pickRow } from "./ui/pickRow";
import { EmptyState } from "./ui/EmptyState";

type Point = { x: number; y: number; z: number };

interface Ring {
  system: string;
  body: string;
  ring: string;
  ringType: string;
  hotspots: number;
  distanceLy: number;
  distanceLs: number | null;
  x: number | null;
  y: number | null;
  z: number | null;
}

interface Seller {
  system: string;
  station: string;
  type: string;
  carrier: boolean;
  pad: "L" | "M" | "S" | "";
  distanceLy: number;
  distanceLs: number | null;
  supply: number;
  price: number;
  updatedAt: string | null;
  x: number | null;
  y: number | null;
  z: number | null;
}

interface Result {
  rings: Ring[];
  sellers: Seller[];
  errors: string[];
  /** The lists EDEXO-API answered; the rest came from Spansh (owner 2026-12-10: "Lookups should show EDEXO-API"). */
  fromEdexoApi?: Array<"rings" | "sellers">;
  fromSpansh?: Array<"rings" | "sellers">;
  askedFirst?: "edexo-api";
}

const ls = (n: number | null) => (n == null ? "—" : `${Math.round(n).toLocaleString("en-US")} ls`);

function age(iso: string | null): string {
  if (!iso) return "—";
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (!Number.isFinite(d)) return "—";
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}

/** Who gave a list's rows: EDEXO-API, Spansh, or both merged (review 2026-12-11 A1). */
function sourceOf(r: Result, list: "rings" | "sellers"): string {
  const api = r.fromEdexoApi?.includes(list);
  const sp = r.fromSpansh?.includes(list);
  return api && sp ? "EDEXO-API + Spansh" : api ? "EDEXO-API" : "Spansh";
}

/** The ring's own part of its name: "Barnard's Star 6 B Ring" under body "Barnard's Star 6" is "B Ring". */
function ringLabel(r: Ring): string {
  return r.ring.startsWith(`${r.body} `) ? r.ring.slice(r.body.length + 1) : r.ring;
}

export function TritiumPanel({
  compact = false,
  from = null,
  onPick,
  closePopup,
}: {
  compact?: boolean;
  closePopup?: () => void;
  from?: (Point & { name?: string }) | null;
  onPick?: (at: Point) => void;
} = {}) {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Where the lists were measured from, so a later pick on the map says they are from elsewhere.
  const [askedFrom, setAskedFrom] = useState<(Point & { name?: string }) | null>(null);

  const find = async () => {
    setBusy(true);
    setError(null);
    const q = from ? `?x=${from.x}&y=${from.y}&z=${from.z}` : "";
    try {
      const r = await fetch(`/api/tritium${q}`);
      const j = (await r.json()) as Result & { error?: string };
      if (!r.ok) throw new Error(j.error ?? `Search failed (${r.status})`);
      setResult(j);
      setAskedFrom(from);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const at = (p: { x: number | null; y: number | null; z: number | null }): Point | null =>
    p.x != null && p.y != null && p.z != null ? { x: p.x, y: p.y, z: p.z } : null;
  const rowProps = (p: { x: number | null; y: number | null; z: number | null }) => {
    const point = onPick ? at(p) : null;
    return point
      ? { ...pickRow(() => onPick!(point)), title: "Click to show it on the map" }
      : {};
  };
  // Measured from the ship: the distances move with it. From a picked system they stay.
  const here = useCommanderPosition(useTabInFront());
  const away = (p: { x: number | null; y: number | null; z: number | null; distanceLy: number }) =>
    fmtLyAway(askedFrom ? p.distanceLy : lyFrom(here, p, p.distanceLy));
  const moved =
    result &&
    (from?.x !== askedFrom?.x || from?.y !== askedFrom?.y || from?.z !== askedFrom?.z);

  return (
    <>
      <div className="carriers-fetch">
        <button type="button" className="fdb-chip fdb-chip--on fdb-chip--primary ui-btn ui-btn--primary ui-btn--sm" onClick={() => void find()} disabled={busy}>
          {busy ? "Searching…" : result ? "Search again" : "Find Tritium"}
        </button>
        <span className="dim">
          {moved
            ? `These are from ${askedFrom ? (askedFrom.name ?? "the system picked before") : "your ship"}: search again for ${from ? (from.name ?? "the picked system") : "your ship"}.`
            : `The nearest rings with Tritium hotspots and the nearest stations and carriers selling it, from ${
                from ? (from.name ?? "the system picked on the map") : "your ship"
              }. ${result?.askedFirst === "edexo-api" ? "Asked EDEXO-API and Spansh, the nearest of both lists" : "Asked EDEXO-API (with Spansh) while it is online, else Spansh"}; markets seen in the last 30 days.`}
        </span>
      </div>
      {error ? <EmptyState tone="error">{error}</EmptyState> : null}
      {busy && !result ? <LoadingNote className="fdb-empty" label="Searching…" /> : null}
      {result ? (
        <div className="fdb-scroll tritium-lists">
          {result.errors.length ? <EmptyState tone="error">{result.errors.join(" · ")}</EmptyState> : null}
          <h3 className="tritium-lists__head">
            Rings with hotspots <small className="dim">· {sourceOf(result, "rings")}</small>
          </h3>
          {result.rings.length ? (
            <table className="fdb-table carriers-table">
              <thead>
                <tr>
                  <th>Distance</th>
                  <th>System</th>
                  <th>Ring</th>
                  <th>Hotspots</th>
                  {compact ? null : <th>From arrival</th>}
                </tr>
              </thead>
              <tbody>
                {result.rings.map((r) => (
                  <tr key={r.ring} {...rowProps(r)}>
                    <td>{away(r)}</td>
                    <td>
                      {r.system} <CopySystemButton system={r.system} />
                      {onPick ? null : (
                        <ShowOnMapButton system={r.system} x={r.x} y={r.y} z={r.z} body={r.ring} source="Tritium hotspots" closePopup={closePopup} />
                      )}
                    </td>
                    <td>
                      {r.body.startsWith(r.system) ? r.body.slice(r.system.length).trim() || r.body : r.body}{" "}
                      {ringLabel(r)}
                      {compact ? null : <span className="dim"> · {r.ringType}</span>}
                    </td>
                    <td>{r.hotspots}</td>
                    {compact ? null : <td>{ls(r.distanceLs)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <EmptyState>No ring with a Tritium hotspot is known near there.</EmptyState>
          )}
          <h3 className="tritium-lists__head">
            Stations and carriers selling it <small className="dim">· {sourceOf(result, "sellers")}</small>
          </h3>
          {result.sellers.length ? (
            <table className="fdb-table carriers-table">
              <thead>
                <tr>
                  <th>Distance</th>
                  <th>Station</th>
                  <th>System</th>
                  <th>Pad</th>
                  <th>Stock</th>
                  <th>Price</th>
                  {compact ? null : (
                    <>
                      <th>From arrival</th>
                      <th>Market seen</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {result.sellers.map((s) => (
                  <tr key={`${s.system}|${s.station}`} {...rowProps(s)}>
                    <td>{away(s)}</td>
                    <td>
                      {s.station}
                      {s.carrier ? <span className="carriers-network-badge">Carrier</span> : null}
                    </td>
                    <td>
                      {s.system} <CopySystemButton system={s.system} />
                      {onPick ? null : (
                        <ShowOnMapButton system={s.system} x={s.x} y={s.y} z={s.z} body={s.station} source="Sells Tritium" closePopup={closePopup} />
                      )}
                    </td>
                    <td>{s.pad || "—"}</td>
                    <td>{s.supply.toLocaleString("en-US")} t</td>
                    <td>{s.price.toLocaleString("en-US")} CR</td>
                    {compact ? null : (
                      <>
                        <td>{ls(s.distanceLs)}</td>
                        <td className="dim">{age(s.updatedAt)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <EmptyState>Nobody near there has sold Tritium in the last 30 days.</EmptyState>
          )}
        </div>
      ) : null}
    </>
  );
}
