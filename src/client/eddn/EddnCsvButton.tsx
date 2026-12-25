/**
 * "Export CSV" of the EDDN watch tab's lists: every row the search and filters leave, not only the page on screen, so
 * the rows are asked for when it is pressed.
 */
import { useState } from "react";
import { csvFileName, downloadCsv, toCsv, type CsvColumn } from "../csv";
import { useToast } from "../ui/feedback";

/** Rows asked for at a time (the server's own most). */
const AT_ONCE = 5000;

/**
 * Every row of a paged list, page by page; null when a page could not be read. The list moves while it is read, which
 * can show one row on two pages: `keyOf` keeps it once.
 */
export async function everyRow<T>(
  readPage: (page: number, size: number) => Promise<{ total: number; rows: T[] } | null>,
  keyOf: (r: T) => string,
): Promise<T[] | null> {
  const all = new Map<string, T>();
  for (let page = 0; ; page++) {
    const d = await readPage(page, AT_ONCE);
    if (!d) return null;
    for (const r of d.rows) all.set(keyOf(r), r);
    if (d.rows.length === 0 || (page + 1) * AT_ONCE >= d.total) return [...all.values()];
  }
}

export function EddnCsvButton<T>({ name, columns, rows }: { name: string; columns: readonly CsvColumn<T>[]; rows: () => Promise<T[] | null> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const all = await rows().catch(() => null);
    setBusy(false);
    if (!all) toast.error("The list could not be read, so no file was saved. Try again.");
    else downloadCsv(csvFileName(name), toCsv(all, columns));
  };
  return (
    <button
      type="button"
      className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm"
      disabled={busy}
      title="Every row your search and filters leave, on all pages, as a CSV file for a spreadsheet"
      onClick={() => void save()}
    >
      {busy ? "Saving…" : "Export CSV"}
    </button>
  );
}
