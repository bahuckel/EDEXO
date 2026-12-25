/**
 * Plants to photograph (the owner's build only: the menu shows it while the snapshot says `ownerTools`): every plant
 * whose photo is missing or still ED-DSN's, with the nearest place somebody logged it and where on the body. Asked when
 * the screen first comes to the front, then on a press: it is one Spansh search a plant (server/photoPlants.ts).
 */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { fmtLs, fmtLyAway } from "@shared/format";
import { PHOTO_WANTED_TITLE, type PhotoPlace, type PhotoPlant, type PhotoPlantsAnswer, type PlantSpot } from "@shared/photoPlants";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { lyFrom, useCommanderPosition } from "./commanderPosition";
import { withTransition } from "./motion";
import { titleCaseSpeciesWords } from "./speciesMatchHelpers";
import { useTabInFront } from "./tabs/TabHost";
import { EmptyState } from "./ui/EmptyState";
import { Disclosure } from "./ui/glyphs";
import { LoadingNote } from "./ui/Loading";
import { useModal, useScreenRole } from "./ui/useModal";

export const PHOTO_PLANTS_TITLE = "Plants to photograph";

/** The body's own part of its name: "HIP 32629 1 b" in HIP 32629 is "1 b". */
function bodyLabel(system: string, body: string | null): string {
  if (!body) return "body not known";
  return body.startsWith(`${system} `) ? body.slice(system.length + 1) : body;
}

const spotText = (s: PlantSpot) => `${s.lat.toFixed(2)}, ${s.lon.toFixed(2)}`;

function facts(p: PhotoPlace): string {
  return [
    p.distanceLs != null ? fmtLs(p.distanceLs) : null,
    p.gravityG != null ? `${p.gravityG.toFixed(2)} g` : null,
    p.tempK != null ? `${Math.round(p.tempK).toLocaleString("en-US")} K` : null,
    p.atmosphere,
  ]
    .filter(Boolean)
    .join(" · ");
}

function PlaceCells({ p, away, closePopup }: { p: PhotoPlace; away: number | null; closePopup: () => void }) {
  return (
    <>
      <td>{fmtLyAway(away)}</td>
      <td>
        {p.system} <CopySystemButton system={p.system} />
        <ShowOnMapButton system={p.system} x={p.x} y={p.y} z={p.z} addr={p.addr} body={p.body} source="Plants to photograph" closePopup={closePopup} />
      </td>
      <td>
        {bodyLabel(p.system, p.body)}
        <div className="dim photo-plants__facts">{facts(p)}</div>
      </td>
      <td className="photo-plants__spots" title={p.spots.length ? "Latitude, longitude, as the game shows them on the surface" : undefined}>
        {p.spots.length ? p.spots.slice(0, 2).map((s) => <div key={spotText(s)}>{spotText(s)}</div>) : <span className="dim">not noted</span>}
        {p.spots.length > 2 ? (
          <div className="dim" title={p.spots.map(spotText).join("\n")}>
            + {p.spots.length - 2} more
          </div>
        ) : null}
      </td>
      <td className="photo-plants__also">
        {p.also.map((o) => (
          <div key={o.name}>
            {titleCaseSpeciesWords(o.name)}
            {o.body !== p.body ? <span className="dim"> · on {bodyLabel(p.system, o.body)}</span> : null}
          </div>
        ))}
      </td>
    </>
  );
}

function PlantRows({ plant, away, closePopup }: { plant: PhotoPlant; away: (p: PhotoPlace) => number | null; closePopup: () => void }) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = plant.places;
  return (
    <Fragment>
      <tr>
        <td>
          {titleCaseSpeciesWords(plant.name)}
          {rest.length ? (
            <button type="button" className="photo-plants__more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              <Disclosure open={open} /> {rest.length} more {rest.length === 1 ? "place" : "places"}
            </button>
          ) : null}
        </td>
        <td title={PHOTO_WANTED_TITLE[plant.have]}>{plant.have === "none" ? "none" : "ED-DSN's"}</td>
        {first ? (
          <PlaceCells p={first} away={away(first)} closePopup={closePopup} />
        ) : (
          <td colSpan={5} className="dim">
            {plant.error ? `The search failed: ${plant.error}` : "Nobody has logged it anywhere Spansh knows of."}
          </td>
        )}
      </tr>
      {open
        ? rest.map((p) => (
            <tr key={p.body ?? p.system} className="photo-plants__other">
              <td />
              <td />
              <PlaceCells p={p} away={away(p)} closePopup={closePopup} />
            </tr>
          ))
        : null}
    </Fragment>
  );
}

export function PhotoPlantsScreen({ onClose }: { onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const front = useTabInFront();
  const here = useCommanderPosition(front);
  const [answer, setAnswer] = useState<PhotoPlantsAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const find = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/owner/photo-plants");
      const j = (await r.json().catch(() => null)) as PhotoPlantsAnswer | { ok: false; error?: string } | null;
      if (!r.ok || !j) throw new Error(`The search failed (${r.status})`);
      if (!j.ok) throw new Error(j.error ?? "The search failed");
      setAnswer(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const asked = useRef(false);
  useEffect(() => {
    if (!front || asked.current) return;
    asked.current = true;
    void find();
  }, [front, find]);

  const plants = answer?.plants ?? [];
  const none = plants.filter((p) => p.have === "none").length;
  const moved = answer ? lyFrom(here, answer.from, 0) : 0;
  // The rows move with the ship; which place is the nearest was settled where the search was made.
  const away = (p: PhotoPlace) => lyFrom(here, p, p.distanceLy);
  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div ref={dialogRef} className="modal-panel fdb-panel" {...screenRole} aria-label={PHOTO_PLANTS_TITLE} onClick={(ev) => ev.stopPropagation()}>
        <header className="fdb-head">
          <div>
            <h2 className="fdb-title">{PHOTO_PLANTS_TITLE}</h2>
            <p className="dim fdb-sub">
              The nearest place each plant was logged, from Spansh, for the ones whose photo is missing or still ED-DSN's. Only in your own build.
            </p>
          </div>
          <button type="button" className="modal-close" onClick={() => withTransition(onClose)} aria-label="Close">
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </header>
        <div className="carriers-fetch">
          <button type="button" className="fdb-chip fdb-chip--on fdb-chip--primary ui-btn ui-btn--primary ui-btn--sm" onClick={() => void find()} disabled={busy}>
            {busy ? "Searching…" : answer ? "Search again from here" : "Search"}
          </button>
          {answer ? (
            <span className="dim">
              {plants.length} to go: {none} without a photo, {plants.length - none} with ED-DSN's.
              {moved != null && moved >= 1 ? ` You are ${fmtLyAway(moved)} from where this was searched.` : ""}
            </span>
          ) : null}
        </div>
        {error ? <EmptyState tone="error">{error}</EmptyState> : null}
        {busy && !answer ? <LoadingNote className="fdb-empty" label="Searching…" /> : null}
        {answer && !plants.length ? <EmptyState>Every plant has a photo of its own.</EmptyState> : null}
        {plants.length ? (
          <div className="fdb-scroll">
            <table className="fdb-table carriers-table photo-plants">
              <thead>
                <tr>
                  <th>Plant</th>
                  <th>Photo now</th>
                  <th>Distance</th>
                  <th>System</th>
                  <th>Body</th>
                  <th>Where it stands</th>
                  <th>Also there</th>
                </tr>
              </thead>
              <tbody>
                {plants.map((p) => (
                  <PlantRows key={p.id} plant={p} away={away} closePopup={onClose} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </div>
  );
}
