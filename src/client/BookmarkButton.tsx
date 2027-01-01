/**
 * The bookmark ☆ on the system card and the galaxy map's Bookmark button, with their editor
 * (shared/bookmarks.ts). Apart from the list window (Bookmarks.tsx), so the system card — always on
 * screen — does not pull the window into the main bundle (plan 2.6, Fable 9.2).
 */
import { useEffect, useState } from "react";
import { Popover } from "./ui/Popover";
import type { AppSnapshot } from "@shared/types";
import {
  MAX_NOTE_LENGTH,
  PRESET_TAGS,
  normaliseTag,
  type BookmarkDTO,
  type BookmarksListDTO,
} from "@shared/bookmarks";
import { memoOnSnapSlice, type SnapSlice } from "./snapSlice";
import { sendJson } from "./http";
import { Star } from "lucide-react";

/*
  Both answer null / false when the server cannot be reached (a restart, a phone off the LAN) instead of throwing
  (audit 2026-10-22): the rejection went unhandled, the Save button stayed disabled for good and Remove never closed.
*/
async function saveBookmark(b: Partial<BookmarkDTO> & { system: string }): Promise<BookmarkDTO | null> {
  try {
    const r = await sendJson("/api/bookmarks", b);
    const j = (await r.json().catch(() => null)) as { ok?: boolean; bookmark?: BookmarkDTO } | null;
    if (j?.ok) window.dispatchEvent(new Event(BOOKMARKS_CHANGED));
    return j?.ok && j.bookmark ? j.bookmark : null;
  } catch {
    return null;
  }
}

export async function removeBookmark(id: string): Promise<boolean> {
  try {
    const r = await fetch(`/api/bookmarks/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (r.ok) window.dispatchEvent(new Event(BOOKMARKS_CHANGED));
    return r.ok;
  } catch {
    return false;
  }
}

/** Bodies worth offering in the picker: the system's bio bodies and its notable ones. */
function bodyChoices(snap: Pick<AppSnapshot, "bodies" | "notableBodies">): { key: string; label: string }[] {
  const out = new Map<string, string>();
  for (const b of snap.bodies ?? []) out.set(b.state.key, b.tabLabel || b.state.bodyName || b.state.key);
  for (const n of snap.notableBodies ?? []) {
    const k = `${n.systemAddress}:${n.bodyId}`;
    if (!out.has(k)) out.set(k, `${n.bodyLabelShort} — ${n.tag}`);
  }
  return [...out]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** Tag chips: presets first, then the commander's own, then a box to add one. */
function TagPicker({
  tags,
  custom,
  onChange,
}: {
  tags: string[];
  custom: string[];
  onChange: (t: string[]) => void;
}) {
  const [text, setText] = useState("");
  const has = (t: string) => tags.some((x) => x.toLowerCase() === t.toLowerCase());
  const toggle = (t: string) =>
    onChange(has(t) ? tags.filter((x) => x.toLowerCase() !== t.toLowerCase()) : [...tags, t]);
  const all = [
    ...PRESET_TAGS,
    ...custom.filter((c) => !PRESET_TAGS.some((p) => p.toLowerCase() === c.toLowerCase())),
  ];
  for (const t of tags) if (!all.some((a) => a.toLowerCase() === t.toLowerCase())) all.push(t);
  const add = () => {
    const t = normaliseTag(text);
    if (t && !has(t)) onChange([...tags, t]);
    setText("");
  };
  return (
    <div className="bm-tags">
      {all.map((t) => (
        <button
          key={t}
          type="button"
          className={`fdb-chip${has(t) ? " fdb-chip--on" : ""}`}
          aria-pressed={has(t)}
          onClick={() => toggle(t)}
        >
          {t}
        </button>
      ))}
      <input
        className="bm-tag-input"
        value={text}
        maxLength={32}
        placeholder="+ your own tag"
        aria-label="Add a tag"
        onChange={(ev) => setText(ev.target.value)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

/** The bookmark form, for a new one or an existing one. */
export function BookmarkEditor({
  initial,
  bodies,
  pos = null,
  onSaved,
  onCancel,
}: {
  initial: Partial<BookmarkDTO> & { system: string; systemAddress: number | null };
  bodies: { key: string; label: string }[];
  pos?: { x: number; y: number; z: number } | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [tags, setTags] = useState<string[]>(initial.tags ?? []);
  const [note, setNote] = useState(initial.note ?? "");
  const [bodyKey, setBodyKey] = useState<string>(initial.bodyKey ?? "");
  const [custom, setCustom] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void fetch("/api/bookmarks")
      .then((r) => r.json())
      .then((j: BookmarksListDTO) => setCustom(j.customTags ?? []))
      .catch(() => {});
  }, []);
  const body = bodies.find((b) => b.key === bodyKey);
  const save = async () => {
    setBusy(true);
    setFailed(false);
    let ok: BookmarkDTO | null = null;
    try {
      ok = await saveBookmark({
        ...(initial.id ? { id: initial.id } : {}),
        system: initial.system,
        systemAddress: initial.systemAddress,
        bodyKey: bodyKey || null,
        body: bodyKey ? (body?.label.split(" — ")[0] ?? initial.body ?? null) : null,
        tags,
        note,
        pos,
      });
    } finally {
      // Whatever happened, the button works again: it stayed disabled after a failed request (audit 2026-10-22).
      setBusy(false);
    }
    if (ok) onSaved();
    else setFailed(true);
  };
  return (
    <div className="bm-editor">
      <div className="bm-editor__head">
        <strong>{initial.system}</strong>
        {bodies.length ? (
          <select value={bodyKey} onChange={(ev) => setBodyKey(ev.target.value)} aria-label="Body">
            <option value="">the whole system</option>
            {bodies.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <TagPicker tags={tags} custom={custom} onChange={setTags} />
      <textarea
        className="bm-note"
        value={note}
        maxLength={MAX_NOTE_LENGTH}
        placeholder="Note (optional)"
        rows={3}
        onChange={(ev) => setNote(ev.target.value)}
      />
      {/* Inline, not a toast: the galaxy map's own window has no toast area. */}
      {failed ? (
        <p className="msg err" role="alert">
          Could not save the bookmark. Try again.
        </p>
      ) : null}
      <div className="bm-editor__actions">
        <button type="button" className="fdb-chip fdb-chip--on fdb-chip--primary ui-btn ui-btn--primary ui-btn--sm" disabled={busy} onClick={() => void save()}>
          {initial.id ? "Save" : "Bookmark"}
        </button>
        <button type="button" className="fdb-chip" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * A bookmark button with its editor (owner, 2026-09-30: "the galaxy map should bookmark a system and
 * take notes, and the star on the main screen should work the same"). The editor opens on the page,
 * not inside the (clipped) card. `existing` is the system's first bookmark, when there is one.
 */
export function BookmarkButton({
  system,
  systemAddress,
  pos,
  existing,
  bodies = [],
  variant = "star",
}: {
  system: string;
  systemAddress: number | null;
  pos?: { x: number; y: number; z: number } | null;
  existing: BookmarkDTO | null;
  bodies?: { key: string; label: string }[];
  /** "star": the ☆ drawn by CSS (system card); "button": a labelled button (galaxy map). */
  variant?: "star" | "button";
}) {
  // What the editor was opened for, null while it is closed. A jump meanwhile makes this another system's button: the
  // open editor stays with its own system, or its note would be saved over the other one's.
  const now = { system, systemAddress, pos: pos ?? null, existing, bodies };
  const [openFor, setOpenFor] = useState<typeof now | null>(null);
  const edited = openFor ?? now;
  const [removeFailed, setRemoveFailed] = useState(false);
  const setOpen = (v: boolean) => {
    setOpenFor(v ? now : null);
    if (v) setRemoveFailed(false);
  };
  const title = existing
    ? `Bookmarked: ${[existing.body, existing.tags.join(", "), existing.note].filter(Boolean).join(" · ") || "no tags"} — click to edit`
    : "Bookmark this system: tags and a note";
  return (
    <span className="bm-star-wrap">
      {/* Opened, placed and closed by ui/Popover (Radix): below the button, or above it when there is no
          room, inside the window; focus in and back, Escape, outside click. At the end of <body>, as before. */}
      <Popover
        open={openFor != null}
        onOpenChange={setOpen}
        label="Bookmark"
        className="bm-popover"
        portal
        trigger={
          variant === "star" ? (
            <button type="button" className={`bm-star${existing ? " bm-star--on" : ""}`} title={title} aria-label={title}>
              {/* The glyph is drawn by CSS, so the system name's text stays just the name. */}
            </button>
          ) : (
            <button type="button" className={`g3d-btn bm-btn ui-btn ui-btn--secondary ui-btn--sm${existing ? " bm-btn--on" : ""}`} title={title}>
              <Star size={14} strokeWidth={2} fill={existing ? "currentColor" : "none"} aria-hidden="true" />
              {existing ? "Bookmarked" : "Bookmark"}
            </button>
          )
        }
      >
        <BookmarkEditor
          initial={edited.existing ?? { system: edited.system, systemAddress: edited.systemAddress }}
          bodies={edited.bodies}
          pos={edited.pos}
          onSaved={() => setOpen(false)}
          onCancel={() => setOpen(false)}
        />
        {edited.existing ? (
          <button
            type="button"
            className="bm-remove"
            // Closes once it is gone; when it could not be removed, stays open and says so (audit 2026-10-22).
            onClick={() =>
              void removeBookmark(edited.existing!.id).then((ok) => {
                if (ok) setOpen(false);
                else setRemoveFailed(true);
              })
            }
          >
            Remove bookmark
          </button>
        ) : null}
        {removeFailed ? (
          <p className="msg err" role="alert">
            Could not remove the bookmark. Try again.
          </p>
        ) : null}
      </Popover>
    </span>
  );
}

/** The ☆ beside the system name: filled when the system has a bookmark (the list holds the rest). */
export const BOOKMARK_STAR_FIELDS = [
  "bookmarksHere",
  "viewingSystemAddress",
  "currentSystemAddress",
  "bodies",
  "notableBodies",
] as const;

/** Re-rendered when the system's bookmark or bodies change, not on every push (snapSlice.ts). */
export const BookmarkStar = memoOnSnapSlice(BOOKMARK_STAR_FIELDS, function BookmarkStar({
  snap,
  system,
}: {
  snap: SnapSlice<(typeof BOOKMARK_STAR_FIELDS)[number]>;
  system: string;
}) {
  const here = snap.bookmarksHere ?? [];
  return (
    <BookmarkButton
      system={system}
      systemAddress={snap.viewingSystemAddress ?? snap.currentSystemAddress ?? null}
      existing={here[0] ?? null}
      bodies={bodyChoices(snap)}
    />
  );
});

const isOf = (b: BookmarkDTO, system: string, systemAddress: number | null) =>
  systemAddress != null && b.systemAddress != null
    ? b.systemAddress === systemAddress
    : b.system.toLowerCase() === system.toLowerCase();

/**
 * The same button for a system that is not on screen (the galaxy map): it looks its bookmark up
 * itself, and again after a save, so the label follows.
 */
export function SystemBookmarkButton({
  system,
  systemAddress,
  pos,
}: {
  system: string;
  systemAddress: number | null;
  pos?: { x: number; y: number; z: number } | null;
}) {
  const [existing, setExisting] = useState<BookmarkDTO | null>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let live = true;
    void fetch("/api/bookmarks")
      .then((r) => r.json())
      .then((j: BookmarksListDTO) => {
        if (live) setExisting((j.items ?? []).find((b) => isOf(b, system, systemAddress)) ?? null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [system, systemAddress, rev]);
  // Re-read once the editor has saved or removed (bookmarks changed elsewhere reach it on reopen).
  useEffect(() => {
    const onChange = () => setRev((v) => v + 1);
    window.addEventListener(BOOKMARKS_CHANGED, onChange);
    return () => window.removeEventListener(BOOKMARKS_CHANGED, onChange);
  }, []);
  // Another system picked and its bookmark not read yet: the one before's is not this one's.
  const own = existing && isOf(existing, system, systemAddress) ? existing : null;
  return <BookmarkButton system={system} systemAddress={systemAddress} pos={pos} existing={own} variant="button" />;
}

/** Fired after a bookmark is saved or removed, so a button off the snapshot can re-read. */
const BOOKMARKS_CHANGED = "edexo:bookmarks-changed";
