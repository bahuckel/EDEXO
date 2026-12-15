/**
 * The boxel's metallicity on the System card (owner 2026-12-05: "display current boxel metallicity in the system card
 * ... and make it clickable, so it displays data about it"). One chip with the level; a click opens what it means for
 * the boxel's systems against the mass code's average (shared/metallicity.ts, docs/plan-1.4.5.md §1d). Procedural
 * systems only; a boxel nothing has read yet shows "No data" and what to scan to read it (owner 2026-12-05).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { METAL_LEVEL_SHORT, type SystemMetalAnswer, type SystemMetalDTO, type SystemMetalNoData } from "@shared/metallicity";
import { Popover } from "./ui/Popover";
import { sendJson } from "./http";

interface MetalFileStatus {
  present: boolean;
  boxels: number | null;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
  release: { boxels: number; bytes: number } | null;
  /** Here, and the release holds another one (server/boxelMetalFile.ts). */
  update?: boolean;
}

/*
  A metallicity file landed (this offer or Options → Download / update data): every chip asks again. The server lets
  go of its tables when the file is in place, but the chip's own answer was keyed on the system and its scans only
  (review 2026-12-05 night: it kept "No data" until the next jump).
*/
let metalFileVersion = 0;
const metalFileListeners = new Set<() => void>();
export function bumpMetalFileVersion(): void {
  metalFileVersion++;
  for (const f of metalFileListeners) f();
}
const subscribeMetalFile = (f: () => void) => {
  metalFileListeners.add(f);
  return () => metalFileListeners.delete(f);
};

/**
 * The full metallicity file, offered where the shipped one has nothing or only the EDDN year (owner 2026-12-05: "Big
 * factor file > Separate download"; server/boxelMetalFile.ts), and its update when the release holds a newer one (owner
 * 2026-12-15). Nothing shows when it is here and current, or the release has none.
 */
export function MetalFileOffer() {
  const [st, setSt] = useState<MetalFileStatus | null>(null);
  // Started from this panel: once it is in place, say so here (and nowhere else).
  const [started, setStarted] = useState(false);
  const wasDownloading = useRef(false);
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/boxel/metal-file");
      if (!r.ok) return;
      const next = (await r.json()) as MetalFileStatus;
      if (wasDownloading.current && !next.downloading && next.present) bumpMetalFileVersion();
      wasDownloading.current = !!next.downloading;
      setSt(next);
    } catch {
      /* no offer */
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!st?.downloading) return;
    const t = window.setInterval(() => void load(), 1000);
    return () => window.clearInterval(t);
  }, [st?.downloading, load]);
  if (!st) return null;
  const d = st.downloading;
  if (st.present && !st.update && !d)
    return started && st.boxels != null ? (
      <p className="sys-metal-pop__line dim">Full file in place: {(st.boxels / 1e6).toFixed(1)} million boxels.</p>
    ) : null;
  if (!st.release && !d) return null;
  const pct = d && d.total ? Math.round((d.done / d.total) * 100) : null;
  return (
    <p className="sys-metal-pop__line" title="Every main star in Spansh's dump and the EDDN year: the boxel's metallicity for far more boxels than the installer carries. It lands beside your settings; an update leaves it alone.">
      {d ? (
        <>Downloading the full metallicity file{pct != null ? ` (${pct} %)` : ""}…</>
      ) : !st.release ? null : st.present ? (
        <button
          type="button"
          className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
          title="The release holds a newer full file. It replaces yours whole."
          onClick={() => {
            setStarted(true);
            void sendJson("/api/boxel/metal-file/download", {}).then(() => load());
          }}
        >
          Update the full metallicity file ({(st.release.boxels / 1e6).toFixed(1)} million boxels, {Math.round(st.release.bytes / 1e6)} MB)
        </button>
      ) : (
        <button
          type="button"
          className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
          onClick={() => {
            setStarted(true);
            void sendJson("/api/boxel/metal-file/download", {}).then(() => load());
          }}
        >
          Download the full metallicity file ({(st.release.boxels / 1e6).toFixed(1)} million boxels, {Math.round(st.release.bytes / 1e6)} MB)
        </button>
      )}
      {st.error ? <span className="dim"> · Last try: {st.error}</span> : null}
    </p>
  );
}

/** The boxel's metallicity for `name` (`address` when the snapshot holds it exactly); null before the answer. */
export function useSystemMetal(name: string | null, address: number | null, refresh: string): SystemMetalAnswer | null {
  const [got, setGot] = useState<Kept<SystemMetalAnswer> | null>(null);
  const fileVersion = useSyncExternalStore(subscribeMetalFile, () => metalFileVersion);
  const sys = `${name ?? ""}|${address ?? ""}`;
  const key = `${sys}|${refresh}|${fileVersion}`;
  useEffect(() => {
    if (!name) return;
    let live = true;
    const q = new URLSearchParams({ name });
    if (address != null && Number.isSafeInteger(address)) q.set("address", String(address));
    void fetch(`/api/boxel/metal?${q}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: SystemMetalAnswer | null) => {
        if (live) setGot((g) => keepIfSame(g, sys, j?.ok ? j : null));
      })
      .catch(() => {
        // A failed ask keeps what the card shows for this system; another system's is not shown.
        if (live) setGot((g) => (g?.sys === sys ? g : { sys, value: null, json: "null" }));
      });
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return got?.sys === sys ? got.value : null;
}

/**
 * The last answer for a system, kept while a newer ask runs (owner 2026-12-10: the System card "gets refreshed on every
 * body scan ... only change it if values change"): the asks still follow the scans, but the chips stay as they are
 * and change only when an answer differs.
 */
export type Kept<T> = { sys: string; value: T | null; json: string };
export function keepIfSame<T>(g: Kept<T> | null, sys: string, value: T | null): Kept<T> {
  const json = JSON.stringify(value);
  return g && g.sys === sys && g.json === json ? g : { sys, value, json };
}

/** A boxel nothing has read yet: "No data", and a click says what to scan there (owner 2026-12-05). */
export function SystemMetalNoDataChip({ d }: { d: SystemMetalNoData }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Boxel metallicity: no data"
      className="sys-metal-pop cockpit-card"
      portal
      contained
      trigger={
        <button type="button" className="sys-chip sys-chip--btn sys-chip--metal-none" title="No metallicity data for this boxel yet: click for how to get it">
          No data
        </button>
      }
    >
      <h3 className="sys-metal-pop__head">Boxel metallicity: no data</h3>
      <p className="sys-metal-pop__line">Nothing has read this boxel's metallicity yet: not your scans, not the shipped data.</p>
      <p className="sys-metal-pop__line">
        {d.kind === "helium"
          ? `To see it, scan a gas giant in one of its systems: mass code ${d.code} stars cannot show it, its gas giants' helium does.`
          : `To see it, scan the arrival star in a few of its systems: main-sequence stars (O to M) show it, though not every one does.`}
      </p>
      {d.kind === "factor" ? <MetalFileOffer /> : null}
    </Popover>
  );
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
        : metal.from === "spansh"
          ? `${metal.witnesses === 1 ? "1 star" : `${metal.witnesses} stars`}, Spansh + EDDN`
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
            : "Fully scanned systems from Spansh's dump and the EDDN year in boxels of this band. The Boxels table's body counts use the same figures."
        }
      >
        From {here[0].toLocaleString("en-GB")} fully scanned systems in this band
        {m.mine ? <>, {m.mine.toLocaleString("en-GB")} of them yours</> : null}.
      </p>
      {metal.from === "eddn" ? <MetalFileOffer /> : null}
    </Popover>
  );
}
