/**
 * The boxel's metallicity on the System card (owner 2026-12-05: "display current boxel metallicity in the system card
 * ... and make it clickable, so it displays data about it"). One chip with the level; a click opens what it means for
 * the boxel's systems against the mass code's average (shared/metallicity.ts, docs/plan-1.4.5.md §1d). Shown only for
 * procedural systems of mass codes b to e whose boxel's metallicity is known (his scans, else the EDDN year's file).
 */
import { useEffect, useState } from "react";
import { METAL_LEVEL_SHORT, type SystemMetalDTO } from "@shared/metallicity";
import { Popover } from "./ui/Popover";

/** The boxel's metallicity for `name` (`address` when the snapshot holds it exactly); null when not known. */
export function useSystemMetal(name: string | null, address: number | null, refresh: number): SystemMetalDTO | null {
  const [got, setGot] = useState<{ key: string; metal: SystemMetalDTO | null } | null>(null);
  const key = `${name ?? ""}|${address ?? ""}|${refresh}`;
  useEffect(() => {
    if (!name) return;
    let live = true;
    const q = new URLSearchParams({ name });
    if (address != null && Number.isSafeInteger(address)) q.set("address", String(address));
    void fetch(`/api/boxel/metal?${q}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { metal?: SystemMetalDTO | null } | null) => {
        if (live) setGot({ key, metal: j?.metal ?? null });
      })
      .catch(() => {
        if (live) setGot({ key, metal: null });
      });
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return got?.key === key ? got.metal : null;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
const pct1 = (x: number) => (x > 0 && x < 0.01 ? "under 1 %" : pct(x));

export function SystemMetalChip({ m }: { m: SystemMetalDTO }) {
  const [open, setOpen] = useState(false);
  const { metal, here, all, band, code, kind } = m;
  const helium = kind === "helium";
  // Short in the panel (owner 2026-12-05: "a little text heavy on the top and bottom"), the how on hover.
  const read =
    metal.from === "scan"
      ? `${metal.witnesses === 1 ? "your scan" : `${metal.witnesses} of your scans`}`
      : metal.from === "eddn"
        ? `${metal.witnesses === 1 ? "1 star" : `${metal.witnesses} stars`}, EDDN year`
        : metal.from === "gasGiants"
          ? `your gas giants in ${metal.witnesses === 1 ? "1 system" : `${metal.witnesses} systems`}`
          : `${metal.witnesses === 1 ? "1 system" : `${metal.witnesses} systems`}, EDAstro`;
  const rows: [string, string, string][] = [
    ["Bodies, when a system has planets", here[2].toFixed(1), all[2].toFixed(1)],
    ["Systems with a gas giant", pct(here[4]), pct(all[4])],
    ["Gas giants with a helium-rich one", pct1(here[5]), pct1(all[5])],
    ["Systems with planets at all", pct(here[1]), pct(all[1])],
  ];
  const types = helium
    ? null
    : metal.level === "high" || metal.level === "rich"
      ? "Planets lean rocky (rocky 39–47 %, high metal content 18–25 %)."
      : metal.level === "poor" || metal.level === "low"
        ? "Planets lean high metal content (41–65 %, rocky 7–24 %)."
        : "Planet types: the usual mix.";
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Boxel metallicity"
      className="sys-metal-pop cockpit-card"
      // At the end of <body>: the System card's cut corner (.cockpit-card clip-path) hid a panel drawn inside it.
      portal
      contained
      trigger={
        <button
          type="button"
          className={`sys-chip sys-chip--btn sys-chip--metal-${metal.level}`}
          title="The boxel's metallicity: click for what it means here"
        >
          {METAL_LEVEL_SHORT[metal.level]}
        </button>
      }
    >
      <h3 className="sys-metal-pop__head">Boxel metallicity: {METAL_LEVEL_SHORT[metal.level].toLowerCase()}</h3>
      {helium ? (
        <p
          className="sys-metal-pop__line"
          title={`Mass code ${code} stars cannot show the boxel's metallicity, so its gas giants' helium stands in: the same hidden value where both are known (mass code d).`}
        >
          Helium <b>{metal.factor.toFixed(2)} %</b> · band {band.from}–{band.to} % · {read}
        </p>
      ) : (
        <p
          className="sys-metal-pop__line"
          title="The boxel's stars' temperature against what their mass gives: one value for the whole boxel, the same hidden value as its gas giants' helium."
        >
          Factor <b>{metal.factor.toFixed(4)}</b> · band {band.from}–{band.to} · {read}
        </p>
      )}
      <table className="sys-metal-pop__table">
        <thead>
          <tr>
            <th />
            <th>This boxel's band</th>
            <th>Mass code {code} average</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, a, b]) => (
            <tr key={k}>
              <th scope="row">{k}</th>
              <td>{a}</td>
              <td className="dim">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {types ? <p className="sys-metal-pop__line">{types}</p> : null}
      <p
        className="sys-metal-pop__line dim"
        title={
          helium
            ? `Fully scanned systems of the EDDN year in mass code ${code} boxels of this helium band. The Boxels table's body counts are not moved by it: for mass code ${code} it did not make them better on held-out boxels.`
            : "Fully scanned systems of the EDDN year in boxels of this band. The Boxels table's body counts use the same figures."
        }
      >
        From {here[0].toLocaleString("en-GB")} fully scanned systems.
      </p>
    </Popover>
  );
}
