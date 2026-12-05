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
  const { metal, here, all, band, code } = m;
  const read =
    metal.from === "scan"
      ? `read off ${metal.witnesses === 1 ? "the arrival star you scanned" : `${metal.witnesses} arrival stars you scanned`} in this boxel`
      : `read off ${metal.witnesses === 1 ? "one arrival star" : `${metal.witnesses} arrival stars`} of this boxel scanned in the EDDN year`;
  const rows: [string, string, string][] = [
    ["Bodies, when a system has planets", here[2].toFixed(1), all[2].toFixed(1)],
    ["Systems with a gas giant", pct(here[4]), pct(all[4])],
    ["Gas giants with a helium-rich one", pct1(here[5]), pct1(all[5])],
    ["Systems with planets at all", pct(here[1]), pct(all[1])],
  ];
  const types =
    metal.level === "high" || metal.level === "rich"
      ? "Its planets lean rocky: in metal-rich boxels rocky bodies are 39–47 % of planets and moons, high metal content ones 18–25 %."
      : metal.level === "poor" || metal.level === "low"
        ? "Its planets lean to high metal content: in metal-poor boxels those are 41–65 % of planets and moons, rocky ones 7–24 %."
        : "Its planet types are the usual mix.";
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
      <p className="sys-metal-pop__line">
        Factor <b>{metal.factor.toFixed(4)}</b> (band {band.from}–{band.to}), {read}. It is the boxel's stars' temperature
        against what their mass gives, one value for the whole boxel, and the same hidden value as its gas giants'
        helium.
      </p>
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
      <p className="sys-metal-pop__line">{types}</p>
      <p className="sys-metal-pop__line dim">
        Metallicity sets how many bodies and gas giants a system holds, not whether it has planets. Measured on{" "}
        {here[0].toLocaleString("en-GB")} fully scanned systems of this band in the EDDN year; the Boxels table's body
        counts use it.
      </p>
    </Popover>
  );
}
