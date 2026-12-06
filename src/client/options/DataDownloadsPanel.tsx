/**
 * Options → Download / update data (owner 2026-12-05: "a new 'Download/update data' button that opens a panel, shows
 * the downloaded one and the most recent one, with buttons to update one individually or all together. (everywhere we
 * have additional downloads)"). One row per optional download (server/dataDownloads.ts): what is on this PC, what the
 * source has now, a button each, and "Update all" for every row with something newer. Polls while anything runs.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { rowsToUpdate, type DataDownloadDTO, type DataDownloadsDTO } from "@shared/dataDownloads";
import { Dialog } from "../ui/Dialog";
import { sendJson } from "../http";
import { isThisPc } from "../thisPc";
import { bumpMetalFileVersion } from "../SystemMetalChip";

const mb = (n: number) => `${n >= 1e8 ? Math.round(n / 1e6) : (n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB`;

const STATE_WORDS: Record<DataDownloadDTO["state"], string> = {
  missing: "Not downloaded",
  current: "Up to date",
  update: "Update available",
  unknown: "Could not ask the source",
};

const waitWords = (ms: number) => {
  const h = Math.ceil(ms / 3_600_000);
  return h >= 2 ? `EDAstro again in ${h} h` : `EDAstro again in ${Math.max(1, Math.ceil(ms / 60_000))} min`;
};

function Row({ r, onStart, local }: { r: DataDownloadDTO; onStart: (key: string) => void; local: boolean }) {
  const d = r.downloading;
  const pct = d && d.total ? Math.round((d.done / d.total) * 100) : null;
  const waiting = !!(r.waitMs && r.waitMs > 0);
  const action = r.state === "missing" ? "Download" : r.state === "update" ? "Update" : "Download again";
  return (
    <tr className={`data-dl-row data-dl-row--${r.state}`}>
      <th scope="row">
        <span className="data-dl-label">{r.label}</span>
        <span className="data-dl-what dim">{r.what}</span>
      </th>
      <td>{r.here ?? <span className="dim">–</span>}</td>
      <td>
        {r.latest ?? <span className="dim">–</span>}
        {r.bytes != null ? <span className="dim"> · {mb(r.bytes)}</span> : null}
      </td>
      <td className={`data-dl-state data-dl-state--${r.state}`}>
        {d ? `Downloading${pct != null ? ` ${pct} %` : "…"}` : STATE_WORDS[r.state]}
        {r.error ? <span className="data-dl-error" title={r.error}> · failed</span> : null}
      </td>
      <td>
        <button
          type="button"
          className={`btn ui-btn ui-btn--sm ${r.state === "update" || r.state === "missing" ? "ui-btn--primary" : "secondary ui-btn--secondary"}`}
          disabled={!local || !!d || waiting || r.offered === false}
          title={!local ? "Downloads run on the PC with the app" : r.offered === false ? "The source does not offer it yet" : waiting ? waitWords(r.waitMs!) : r.error ?? undefined}
          onClick={() => onStart(r.key)}
        >
          {r.offered === false ? "Not offered yet" : waiting ? waitWords(r.waitMs!) : action}
        </button>
      </td>
    </tr>
  );
}

export function DataDownloadsDialog({ onClose }: { onClose: () => void }) {
  const [st, setSt] = useState<DataDownloadsDTO | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const local = isThisPc();
  const load = useCallback(async (poll = false) => {
    try {
      const r = await fetch(poll ? "/api/data-downloads?poll=1" : "/api/data-downloads");
      if (r.ok) {
        setSt((await r.json()) as DataDownloadsDTO);
        setErr(null);
      } else setErr(`HTTP ${r.status}`);
    } catch (e) {
      setErr(String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const busy = !!st && (st.allRunning || st.rows.some((r) => r.downloading));
  // A download finished: the System card's metallicity chip asks again (the metal file may be what landed).
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) bumpMetalFileVersion();
    wasBusy.current = busy;
  }, [busy]);
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => void load(true), 1000);
    return () => window.clearInterval(t);
  }, [busy, load]);
  const start = (path: string) => void sendJson(path, {}).then(() => load(true));
  const due = st ? rowsToUpdate(st.rows) : [];
  const release = st?.rows.filter((r) => r.source === "release") ?? [];
  const edastro = st?.rows.filter((r) => r.source === "edastro") ?? [];
  const table = (rows: DataDownloadDTO[], caption: string) => (
    <table className="data-dl-table">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th>Data</th>
          <th>On this PC</th>
          <th>Newest</th>
          <th>State</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <Row key={r.key} r={r} local={local} onStart={(k) => start(`/api/data-downloads/${k}`)} />
        ))}
      </tbody>
    </table>
  );
  return (
    <Dialog
      title="Download / update data"
      onClose={onClose}
      className="modal-panel--data-dl"
      helpTitle="What these are"
      help={
        <p>
          The app's optional data, each a download of its own: from EDEXO's galaxy-index release (built from Spansh's galaxy dump) and from EDAstro. They land
          beside your settings, where an app update leaves them alone. "Update all" takes every downloaded one that has something newer, one after the other;
          one you never downloaded stays a button of its own. EDAstro asks to be fetched seldom, so its files wait out their cooldown.
        </p>
      }
    >
      <div className="modal-body data-dl-body">
        <p className="options-oneline">
          <button
            type="button"
            className="btn ui-btn ui-btn--primary ui-btn--md"
            disabled={!local || !due.length || !!st?.allRunning}
            onClick={() => start("/api/data-downloads/all")}
          >
            {st?.allRunning ? "Updating…" : due.length ? `Update all (${due.length})` : "Everything is up to date"}
          </button>
          {!local ? <span className="dim"> Downloads run on the PC with the app.</span> : null}
          {err ? <span className="dim"> {err}</span> : null}
        </p>
        {!st ? <p className="dim">Asking the sources…</p> : null}
        {release.length ? table(release, "EDEXO data (galaxy-index release)") : null}
        {edastro.length ? table(edastro, "EDAstro") : null}
      </div>
    </Dialog>
  );
}

/** The Options row: one button that opens the panel, with how many updates wait. */
export function DataDownloadsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className="options-oneline">
        <button type="button" className="btn secondary ui-btn ui-btn--secondary ui-btn--md" onClick={() => setOpen(true)}>
          Download / update data…
        </button>
        <span className="dim"> The galaxy index, stations, neutron stars and the other optional data, in one place.</span>
      </p>
      {open ? <DataDownloadsDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
