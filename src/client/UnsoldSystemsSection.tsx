/**
 * Unsold exploration scans by system, with "mark sold" (owner, 2026-11-30: "A").
 *
 * The game now and then leaves a system out of a sale's list, and that system's scans then stay unsold in the journals
 * for good (src/server/manualSold.ts). This lists the systems, the oldest first, and lets him mark one sold, or every
 * system scanned before his last sale. Each asks once before it acts; marking works on this PC only.
 */
import { useEffect, useState } from "react";
import { CopySystemButton } from "./CopySystemButton";
import { jsonOrNull, sendJson } from "./http";
import { fmtCount, fmtCrExact } from "@shared/format";

export interface UnsoldSystem {
  address: number;
  system: string;
  fss: number;
  dss: number;
  credits: number;
  firstAt: string;
  lastAt: string;
  current: boolean;
}

interface UnsoldAnswer {
  systems: UnsoldSystem[];
  lastSaleAt: string | null;
}

/** "3 Sep 2025"; the year only when it is not this year. */
function day(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "?";
  const other = d.getUTCFullYear() !== new Date().getUTCFullYear();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(other ? { year: "numeric" } : {}), timeZone: "UTC" });
}

function scannedWhen(s: UnsoldSystem): string {
  const a = day(s.firstAt);
  const b = day(s.lastAt);
  return a === b ? `scanned ${a}` : `scanned ${a} – ${b}`;
}

/** The systems scanned before the last sale: what "everything before my last sale" marks (the server picks the same). */
export function beforeLastSale(systems: readonly UnsoldSystem[], lastSaleAt: string | null): UnsoldSystem[] {
  return lastSaleAt ? systems.filter((s) => !s.current && s.lastAt < lastSaleAt) : [];
}

export function UnsoldSystemsSection({ scanCount }: { scanCount: number }) {
  const [data, setData] = useState<UnsoldAnswer | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  const [confirm, setConfirm] = useState<number | "before" | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // Again when the counts change: a sale, a new scan, or a mark from another window.
  useEffect(() => {
    let live = true;
    fetch("/api/exploration/unsold")
      .then((r) => jsonOrNull<UnsoldAnswer>(r))
      .then((j) => {
        if (!live || !j) return;
        setData(j);
        // Open at first when something old is left: the case this list is for. After that it is his.
        setOpen((o) => o ?? beforeLastSale(j.systems, j.lastSaleAt).length > 0);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [scanCount]);

  if (!data || data.systems.length === 0) return null;
  const before = beforeLastSale(data.systems, data.lastSaleAt);
  const beforeCredits = before.reduce((n, s) => n + s.credits, 0);

  const mark = async (body: { systems: number[] } | { beforeLastSale: true }) => {
    setBusy(true);
    setNote(null);
    try {
      const r = await sendJson("/api/exploration/mark-sold", body);
      if (r.status === 403) {
        setNote("Data can be marked sold only on this PC.");
        return;
      }
      const j = await jsonOrNull<UnsoldAnswer & { marked: number }>(r);
      if (!j) {
        setNote(`Could not mark it sold (HTTP ${r.status}).`);
        return;
      }
      setData({ systems: j.systems, lastSaleAt: j.lastSaleAt });
      setNote(j.marked ? `Marked ${fmtCount(j.marked, "system")} sold.` : "Nothing was left to mark.");
    } catch {
      setNote("Could not reach EDEXO.");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const confirmButtons = (onYes: () => void) => (
    <span className="data-value-unsold-actions">
      <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={busy} onClick={onYes}>
        Yes, mark sold
      </button>
      <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setConfirm(null)}>
        Cancel
      </button>
    </span>
  );

  return (
    <details className="data-value-unsold" open={open ?? false} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        Unsold scans by system{" "}
        <span className="dim tiny">
          · {fmtCount(data.systems.length, "system")}
          {before.length ? ` · ${before.length} from before your last sale` : ""}
        </span>
      </summary>
      <p className="dim tiny">
        The game now and then leaves a system out of a sale, and its scans then stay here for good. If you sold them,
        mark them sold: the mark stays when the journals are read again, and scans you make there later still count.
        There is no undo in the app.
      </p>
      {before.length && data.lastSaleAt ? (
        confirm === "before" ? (
          <div className="data-value-unsold-confirm">
            <span>
              Mark {fmtCount(before.length, "system")} sold ({fmtCrExact(beforeCredits)})?
            </span>
            {confirmButtons(() => void mark({ beforeLastSale: true }))}
          </div>
        ) : (
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm data-value-unsold-all"
            disabled={busy}
            onClick={() => setConfirm("before")}
          >
            Mark sold: everything scanned before my last sale ({day(data.lastSaleAt)}) · {fmtCount(before.length, "system")}
          </button>
        )
      ) : null}
      <ul className="data-value-unsold-list">
        {data.systems.map((s) => (
          <li key={s.address} className="data-value-unsold-row">
            <div className="data-value-unsold-main">
              <div>
                <strong>{s.system}</strong>
                <CopySystemButton system={s.system} />
                {s.current ? <span className="dim tiny"> · you are here</span> : null}
              </div>
              <div className="dim tiny">
                {s.fss} FSS · {s.dss} DSS · {scannedWhen(s)}
              </div>
            </div>
            <span className="data-value-unsold-value">{fmtCrExact(s.credits)}</span>
            {s.current ? null : confirm === s.address ? (
              confirmButtons(() => void mark({ systems: [s.address] }))
            ) : (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--sm"
                disabled={busy}
                onClick={() => setConfirm(s.address)}
              >
                Mark sold
              </button>
            )}
          </li>
        ))}
      </ul>
      {note ? (
        <p className="dim tiny" role="status">
          {note}
        </p>
      ) : null}
    </details>
  );
}
