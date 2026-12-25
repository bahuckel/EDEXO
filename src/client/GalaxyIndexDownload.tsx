/**
 * The galaxy index as its own download (owner, 2026-10-04, plan 4.2: "separate download button marked
 * as EDAstro again, with size"). Shown over the map when the index is not on this PC; the download
 * runs on the server, and the map reloads once it is in place.
 */
import { useCallback, useEffect, useState } from "react";
import { fmtPct } from "@shared/format";

interface IndexStatus {
  present: boolean;
  files?: { name: string; bytes: number | null }[];
  downloading: { name: string; done: number; total: number | null } | null;
  error: string | null;
  downloadBytes: number | null;
  /** The release holds newer files (galaxyIndexFiles.ts); null until it has been asked. */
  updateAvailable?: boolean | null;
  /** Systems in the bio index here and on the release (owner, 2026-10-12: systems, not megabytes). */
  systemsHere?: number | null;
  systemsOnRelease?: number | null;
  /** The combined download is running (a part may be between files). */
  busy?: boolean;
  /** The stations and neutron stars come in the same download (owner, 2026-10-13: "combined index"). */
  extrasMissing?: number;
  extraBytes?: number;
}

const mb = (n: number) => `${Math.round(n / 1e6).toLocaleString("en-US")} MB`;

/** 5.3 million, 10.3k, 870. */
export function fmtSystems(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)} million`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  return String(n);
}

export function GalaxyIndexDownload() {
  const [st, setSt] = useState<IndexStatus | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/galaxy/index");
      if (r.ok) setSt((await r.json()) as IndexStatus);
    } catch {
      /* the next poll */
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // While it downloads: poll, and reload the map the moment the index is there.
  useEffect(() => {
    if (!st?.downloading) return;
    const t = window.setInterval(() => void load(), 1000);
    return () => window.clearInterval(t);
  }, [st?.downloading, load]);
  useEffect(() => {
    if (st?.present && sessionStorage.getItem("galaxyIndexDownloading") === "1") {
      sessionStorage.removeItem("galaxyIndexDownloading");
      window.location.reload();
    }
  }, [st?.present]);

  if (!st || st.present) return null;
  const d = st.downloading;
  const pct = d && d.total ? Math.round((d.done / d.total) * 100) : null;
  return (
    <div className="g3d-index-download" role="dialog" aria-label="Download the galaxy index">
      <h3>The galaxy map needs its index</h3>
      <p>
        Every system with recorded biology — 5.4 million — built from <strong>EDAstro</strong>&apos;s and{" "}
        <strong>EDSM</strong>&apos;s codex data, with the stars and planets from Spansh&apos;s galaxy dump; the stations (for Stations and
        nearest services) and the neutron stars (for the neutron route) come with it. It is a separate
        download, kept beside your settings so updates leave it alone.
      </p>
      {d ? (
        <div className="g3d-index-download__progress" aria-live="polite">
          <div className="g3d-index-download__bar">
            <span style={{ transform: `scaleX(${(pct ?? 5) / 100})` }} />
          </div>
          <span>
            {d.name}: {mb(d.done)}
            {d.total ? ` of ${mb(d.total)}` : ""}
            {pct != null ? ` (${fmtPct(pct)})` : ""}
          </span>
        </div>
      ) : (
        <button
          type="button"
          className="g3d-btn g3d-btn--primary-small ui-btn ui-btn--primary ui-btn--sm"
          onClick={() => {
            sessionStorage.setItem("galaxyIndexDownloading", "1");
            void fetch("/api/galaxy/index/download", { method: "POST" }).then(() => load());
          }}
          title={`Download the galaxy index (EDAstro and EDSM codex data) from the app's GitHub release${st.downloadBytes ? ` · ${mb(st.downloadBytes)}` : ""}`}
        >
          Download from EDAstro and EDSM data
          {st.systemsOnRelease
            ? ` · ${fmtSystems(st.systemsOnRelease)} systems`
            : st.downloadBytes
              ? ` · ${mb(st.downloadBytes)}`
              : ""}
        </button>
      )}
      {st.error ? <p className="g3d-error">The download stopped: {st.error}. Try again.</p> : null}
    </div>
  );
}
