/**
 * Your largest and smallest of every star type and planet class you have scanned, beside EDAstro's galactic records.
 * The galactic ones download only when asked.
 */
import { useCallback, useEffect, useState } from "react";
import { formatRadius, type RecordRowDTO } from "@shared/notices";
import { jsonOrNull, sendJson } from "../http";
import { EmptyState } from "../ui/EmptyState";
import { LoadingNote } from "../ui/Loading";
import { RetryButton } from "./parts";

interface RecordsResponse {
  rows: RecordRowDTO[];
  galactic: {
    haveData: boolean;
    count: number;
    fetchedAtMs: number | null;
    cooldownMsRemaining: number;
    sizeLabel: string;
  };
}

export function RecordsSection() {
  // undefined while the first answer is on its way; null when there is none.
  const [data, setData] = useState<RecordsResponse | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useCallback(() => {
    setData(undefined);
    void fetch("/api/records")
      .then(jsonOrNull<RecordsResponse>)
      .then((j: RecordsResponse | null) => setData(j?.rows ? j : null))
      .catch(() => setData(null));
  }, []);
  useEffect(read, [read]);
  const download = () => {
    setBusy(true);
    setError(null);
    void sendJson("/api/records/fetch-galactic", { force: true })
      .then((r) => r.json())
      .then((j: RecordsResponse & { ok?: boolean; error?: string }) => {
        if (j.ok) setData(j);
        else setError(j.error ?? "EDAstro could not be reached.");
      })
      .catch(() => setError("EDAstro could not be reached."))
      .finally(() => setBusy(false));
  };
  if (data === undefined) return <LoadingNote label="Reading your records…" />;
  if (!data)
    return (
      <EmptyState tone="error" action={<RetryButton onClick={read} />}>
        Your records could not be read.
      </EmptyState>
    );
  if (!data.rows.length) return <EmptyState>No records yet: scan a star or a planet.</EmptyState>;
  const g = data.galactic;
  const cell = (
    r: { radius: number; body: string } | undefined,
    subject: RecordRowDTO["subject"],
    mine?: boolean,
  ) =>
    r ? (
      <td className={`stats-rec__v${mine ? " stats-rec__v--mine" : ""}`} title={r.body}>
        {formatRadius(r.radius, subject)}
        <small>{r.body}</small>
      </td>
    ) : (
      <td className="dim">—</td>
    );
  return (
    <>
      <h3 className="stats-h3">Records, all time</h3>
      <div className="stats-rec__bar">
        <span className="dim">
          Your largest and smallest of every type you have scanned
          {g.haveData ? ", beside EDAstro's galactic records" : ""}.
        </span>
        <button type="button" className="btn-top-toggle" disabled={busy} onClick={download}>
          {busy
            ? "Downloading…"
            : g.haveData
              ? "Refresh galactic records"
              : `Download galactic records (${g.sizeLabel})`}
        </button>
        {g.fetchedAtMs ? (
          <span className="dim tiny">EDAstro, {new Date(g.fetchedAtMs).toLocaleDateString()}</span>
        ) : null}
      </div>
      {error ? <p className="options-error">{error}</p> : null}
      <div className="stats-rec__scroll">
        <table className="stats-rec">
          <thead>
            <tr>
              <th>Type</th>
              <th className="stats-rec__n">Scanned</th>
              <th>Your largest</th>
              {g.haveData ? <th>Galactic largest</th> : null}
              <th>Your smallest</th>
              {g.haveData ? <th>Galactic smallest</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.key}>
                <td>{r.label}</td>
                <td className="stats-rec__n">{r.count.toLocaleString("en-US")}</td>
                {cell(r.largest, r.subject, true)}
                {g.haveData ? cell(r.galactic?.largest, r.subject) : null}
                {cell(r.smallest, r.subject, true)}
                {g.haveData ? cell(r.galactic?.smallest, r.subject) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
