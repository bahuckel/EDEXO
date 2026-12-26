/**
 * Options › Journals and install: the one-off copies kept in the app's data folder before a rebuild or a migration
 * (server/oldCopies.ts), with their sizes, and one button that removes them after a second click. Never automatic.
 */
import { useEffect, useState } from "react";
import { sendJson, jsonOrNull } from "../http";
import { OptionMore, OptionRow } from "./OptionParts";

interface OldCopy {
  path: string;
  bytes: number;
  modified: string;
}

const size = (b: number) =>
  b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${Math.round(b / 1e6).toLocaleString("en-US")} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;

export function OldCopiesPanel() {
  const [list, setList] = useState<{ files: OldCopy[]; bytes: number } | null>(null);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    void fetch("/api/old-copies", { signal: ac.signal })
      .then(jsonOrNull<{ files: OldCopy[]; bytes: number }>)
      .then((j: { files: OldCopy[]; bytes: number } | null) => j && setList(j))
      .catch(() => undefined);
    return () => ac.abort();
  }, []);

  const remove = async () => {
    if (!list) return;
    setBusy(true);
    try {
      const r = await sendJson("/api/old-copies/remove", { paths: list.files.map((f) => f.path) });
      const j = (await r.json().catch(() => null)) as
        | { removed?: string[]; skipped: string[]; files: OldCopy[]; bytes: number; error?: string }
        | null;
      // A refusal (403 on a phone: removing is for this PC only) read as a list threw a TypeError.
      if (!r.ok || !j || !Array.isArray(j.removed)) {
        setNote(r.status === 403 ? "Old copies can be removed only on this PC." : `Could not remove them (${j?.error ?? `HTTP ${r.status}`}).`);
        return;
      }
      setNote(
        `Removed ${j.removed.length} cop${j.removed.length === 1 ? "y" : "ies"}${j.skipped.length ? `; ${j.skipped.length} could not be removed (in use?)` : ""}.`,
      );
      setList({ files: j.files, bytes: j.bytes });
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setArmed(false);
    }
  };

  const found = list?.files.length ? list : null;
  return (
    <OptionRow
      label="Old copies"
      note={
        found
          ? `${found.files.length} kept before a rebuild or a migration, ${size(found.bytes)}; nothing uses them, and your backups are not touched`
          : list
            ? "none"
            : "looking…"
      }
      below={
        <>
          {found ? (
            <OptionMore title="Show them">
              <ul className="options-old-copies">
                {found.files.map((f) => (
                  <li key={f.path}>
                    <code>{f.path}</code> <span className="dim">{size(f.bytes)} · {f.modified.slice(0, 10)}</span>
                  </li>
                ))}
              </ul>
            </OptionMore>
          ) : null}
          {note ? <p className="dim tiny">{note}</p> : null}
        </>
      }
    >
      {!found ? null : armed ? (
        <>
          <button type="button" className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void remove()}>
            {busy ? "Removing…" : `Remove all ${found.files.length} (${size(found.bytes)})`}
          </button>
          <button type="button" className="btn-top-toggle" onClick={() => setArmed(false)}>
            Keep them
          </button>
        </>
      ) : (
        <button type="button" className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setArmed(true)}>
          Remove old copies…
        </button>
      )}
    </OptionRow>
  );
}
