/**
 * The Bookmarks window (shared/bookmarks.ts): filter by tag, search, nearest or newest first. The ☆
 * and the button with their editor are in BookmarkButton.tsx.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { withTransition } from "./motion";
import { showPickedSystem } from "./tabs/tabStore";
import { type BookmarkRowDTO, type BookmarksListDTO } from "@shared/bookmarks";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import { LoadingNote } from "./ui/Loading";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { lyFrom, useCommanderPosition } from "./commanderPosition";
import { useTabInFront } from "./tabs/TabHost";
import { isStr, isStrArr, usePersistedState } from "./usePersistedState";
import { BookmarkEditor, removeBookmark } from "./BookmarkButton";
import { fmtLyAway } from "@shared/format";
import { usePullToRefresh } from "./ui/usePullToRefresh";
import { sendJson } from "./http";
import { onServerChange } from "./serverChanges";
import { EmptyState } from "./ui/EmptyState";
import { useConfirm, useToast } from "./ui/feedback";

const ly = fmtLyAway;

/** The Bookmarks window: filter by tag, search, nearest or newest first. */
export function BookmarksModal({
  onClose,
  currentSystemAddress,
}: {
  onClose: () => void;
  currentSystemAddress: number | null;
}) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const [data, setData] = useState<BookmarksListDTO | null>(null);
  const [tagFilter, setTagFilter] = usePersistedState<string[]>("bookmarks.tags", [], isStrArr);
  const [sort, setSort] = usePersistedState("bookmarks.sort", "newest", isStr);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<BookmarkRowDTO | null>(null);
  const confirm = useConfirm();
  const toast = useToast();
  // An empty table read as "no bookmarks" while they loaded, and for good when the server did not answer.
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    void fetch("/api/bookmarks")
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((j: BookmarksListDTO) => {
        setData(j);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  // Kept as it was behind another tab: read again on coming back, and when one is set or removed in any window.
  const inFront = useTabInFront();
  useEffect(() => {
    if (!inFront) return;
    load();
    return onServerChange("bookmarks", load);
  }, [inFront, load]);
  // M2: pull the list down at its top to fetch it again.
  const pullRef = usePullToRefresh<HTMLDivElement>(load);

  const tagsInUse = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of data?.items ?? []) for (const t of b.tags) m.set(t.toLowerCase(), t);
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }, [data]);
  // A picked tag that no bookmark carries any more has no chip to unpick it: it does not count, and the next pick
  // drops it from the saved ones.
  const pickedTags = useMemo(() => {
    const picked = new Set(tagFilter.map((t) => t.toLowerCase()));
    return tagsInUse.filter((t) => picked.has(t.toLowerCase()));
  }, [tagFilter, tagsInUse]);
  // The distances move with every jump; the list itself is not asked for again.
  const here = useCommanderPosition(inFront);
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const want = pickedTags.map((t) => t.toLowerCase());
    const list = (data?.items ?? [])
      .filter(
        (b) =>
          want.every((t) => b.tags.some((x) => x.toLowerCase() === t)) &&
          words.every((w) => [b.system, b.body ?? "", b.note, ...b.tags].join(" ").toLowerCase().includes(w)),
      )
      .map((b) => ({ ...b, distanceLy: lyFrom(here, b.pos, b.distanceLy) }));
    if (sort === "nearest") list.sort((a, b) => (a.distanceLy ?? Infinity) - (b.distanceLy ?? Infinity));
    return list;
  }, [data, pickedTags, search, sort, here]);

  const show = (b: BookmarkRowDTO) => {
    void (async () => {
      await sendJson("/api/ui/view-system", {
        systemAddress: b.systemAddress === currentSystemAddress ? null : b.systemAddress,
      });
      if (b.bodyKey) {
        await sendJson("/api/ui/selected-body", { bodyKey: b.bodyKey, focus: true });
      }
    })();
    // Main to the front, the bookmarks staying in their tab (a pop-up closes).
    showPickedSystem(onClose);
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        className="modal-panel fdb-panel"
        {...screenRole}
        aria-label="Bookmarks"
        onClick={(ev) => ev.stopPropagation()}
      >
        <ModalHead
          title="Bookmarks"
          onClose={onClose}
          helpTitle="What is kept here"
          help={
            <p>
              Systems you marked with the ☆ beside a system&apos;s name, with their tags and notes. Kept on
              this PC.
            </p>
          }
        />

        {editing ? (
          <BookmarkEditor
            // Another row's Edit while it is open: a fresh form, not that bookmark with this one's note.
            key={editing.id}
            initial={editing}
            bodies={editing.bodyKey && editing.body ? [{ key: editing.bodyKey, label: editing.body }] : []}
            onSaved={() => {
              setEditing(null);
              load();
            }}
            onCancel={() => setEditing(null)}
          />
        ) : null}

        <div className="carriers-search">
          <input
            type="search"
            className="carriers-search__input"
            value={search}
            onChange={(ev) => setSearch(ev.target.value)}
            placeholder="Search system, body, tag, note"
            aria-label="Search bookmarks"
          />
          <button
            type="button"
            className={`fdb-chip${sort === "nearest" ? " fdb-chip--on" : ""}`}
            onClick={() => setSort(sort === "nearest" ? "newest" : "nearest")}
            aria-pressed={sort === "nearest"}
          >
            Nearest first
          </button>
        </div>
        {tagsInUse.length ? (
          <div className="fdb-filters">
            {tagsInUse.map((t) => {
              const on = pickedTags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  className={`fdb-chip${on ? " fdb-chip--on" : ""}`}
                  aria-pressed={on}
                  onClick={() => setTagFilter(on ? pickedTags.filter((x) => x !== t) : [...pickedTags, t])}
                >
                  {t}
                </button>
              );
            })}
          </div>
        ) : null}

        <div ref={pullRef} className="fdb-scroll">
          <table className="fdb-table carriers-table bm-table">
            <thead>
              <tr>
                <th>Distance</th>
                <th>System</th>
                <th>Tags</th>
                <th>Note</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td>{ly(b.distanceLy)}</td>
                  <td>
                    <strong>{b.system}</strong>
                    <CopySystemButton system={b.system} />
                    <ShowOnMapButton
                      system={b.system}
                      x={b.pos?.x}
                      y={b.pos?.y}
                      z={b.pos?.z}
                      addr={b.systemAddress}
                      body={b.body}
                      source="From your bookmarks"
                      closePopup={onClose}
                    />
                    {b.body ? <div className="dim">{b.body}</div> : null}
                  </td>
                  <td>
                    {b.tags.map((t) => (
                      <span key={t} className="bm-tag">
                        {t}
                      </span>
                    ))}
                  </td>
                  <td className="bm-note-cell">{b.note}</td>
                  <td className="bm-actions">
                    {b.systemAddress != null ? (
                      <button type="button" className="fdb-chip" onClick={() => show(b)}>
                        Show
                      </button>
                    ) : null}
                    <button type="button" className="fdb-chip" onClick={() => setEditing(b)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="fdb-chip"
                      onClick={() => {
                        void confirm({
                          title: "Remove this bookmark?",
                          message: b.note ? `${b.system}, with its note “${b.note}”.` : b.system,
                          confirmLabel: "Remove",
                          tone: "danger",
                        }).then(async (yes) => {
                          if (!yes) return;
                          if (!(await removeBookmark(b.id))) toast.error("Could not remove the bookmark. Try again.");
                          load();
                        });
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!data && failed ? (
          <EmptyState tone="error">Your bookmarks could not be read.</EmptyState>
        ) : !data ? (
          <LoadingNote className="fdb-empty" label="Reading your bookmarks…" />
        ) : data && !data.items.length ? (
          <EmptyState>No bookmarks yet. Press the ☆ beside a system&apos;s name to add one.</EmptyState>
        ) : data && !rows.length ? (
          <EmptyState>
            Nothing matches.{" "}
            {pickedTags.length || search ? (
              <button
                type="button"
                className="fdb-chip"
                onClick={() => {
                  setTagFilter([]);
                  setSearch("");
                }}
              >
                Show all bookmarks
              </button>
            ) : null}
          </EmptyState>
        ) : null}
      </div>
    </div>
  );
}
