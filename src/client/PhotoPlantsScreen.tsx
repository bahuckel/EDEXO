/**
 * Plants to photograph (the owner's build only: the menu shows it while the snapshot says `ownerTools`): every plant
 * whose photo is missing or still ED-DSN's, with the nearest place somebody logged it and where on the body. Asked when
 * the screen first comes to the front, then on a press: it is one Spansh search a plant (server/photoPlants.ts).
 * One he has photographed can be ticked: it goes to the end of the list and its candidates lose their [PHOTO] mark.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { fmtLs, fmtLyAway } from "@shared/format";
import { PHOTO_WANTED_TITLE, type PhotoPlace, type PhotoPlant, type PhotoPlantsAnswer, type PlantSpot } from "@shared/photoPlants";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { lyFrom, useCommanderPosition } from "./commanderPosition";
import { withTransition } from "./motion";
import { titleCaseSpeciesWords } from "./speciesMatchHelpers";
import { useTabInFront } from "./tabs/TabHost";
import { EmptyState } from "./ui/EmptyState";
import { useToast } from "./ui/feedback";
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

interface RowProps {
  away: (p: PhotoPlace) => number | null;
  closePopup: () => void;
  /** The names of the plants ticked as photographed: no reason to go there any more. */
  taken: ReadonlySet<string>;
}

function PlaceCells({ p, away, closePopup, taken }: { p: PhotoPlace } & RowProps) {
  return (
    <>
      <td>{fmtLyAway(away(p))}</td>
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
        {p.also
          .filter((o) => !taken.has(o.name))
          .map((o) => (
            <div key={o.name}>
              {titleCaseSpeciesWords(o.name)}
              {o.body !== p.body ? <span className="dim"> · on {bodyLabel(p.system, o.body)}</span> : null}
            </div>
          ))}
      </td>
    </>
  );
}

function PlantRows({ plant, onTake, ...row }: { plant: PhotoPlant; onTake: (on: boolean) => void } & RowProps) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = plant.places;
  const cls = plant.taken ? "photo-plants__taken" : "";
  return (
    <Fragment>
      <tr className={cls || undefined}>
        <td>
          {titleCaseSpeciesWords(plant.name)}
          {rest.length ? (
            <button type="button" className="photo-plants__more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              <Disclosure open={open} /> {rest.length} more {rest.length === 1 ? "place" : "places"}
            </button>
          ) : null}
        </td>
        <td>
          <div className="photo-plants__now">
            <span title={PHOTO_WANTED_TITLE[plant.have]}>{plant.have === "none" ? "none" : "ED-DSN's"}</span>
            <button
              type="button"
              className={`fdb-chip photo-plants__tick${plant.taken ? " fdb-chip--on" : ""}`}
              aria-pressed={!!plant.taken}
              aria-label={`${titleCaseSpeciesWords(plant.name)}: photographed`}
              title={
                plant.taken
                  ? "You have photographed it; the photo is not in the app yet. Press to take the tick back."
                  : "Tick it once you have photographed it: it goes to the end of the list and loses its [PHOTO] mark."
              }
              onClick={() => onTake(!plant.taken)}
            >
              {plant.taken ? <Check size={13} strokeWidth={2.5} aria-hidden="true" /> : null} Photographed
            </button>
          </div>
        </td>
        {first ? (
          <PlaceCells p={first} {...row} />
        ) : (
          <td colSpan={5} className="dim">
            {plant.error ? `The search failed: ${plant.error}` : "Nobody has logged it anywhere Spansh knows of."}
          </td>
        )}
      </tr>
      {open
        ? rest.map((p) => (
            <tr key={p.body ?? p.system} className={`photo-plants__other ${cls}`.trim()}>
              <td />
              <td />
              <PlaceCells p={p} {...row} />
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
  const toast = useToast();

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

  const take = async (id: string, on: boolean) => {
    const mark = (v: boolean) =>
      setAnswer((a) => a && { ...a, plants: a.plants.map((p) => (p.id === id ? { ...p, taken: v ? (true as const) : undefined } : p)) });
    mark(on);
    try {
      const r = await fetch("/api/owner/photo-plants/taken", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, on }),
      });
      const j = (await r.json().catch(() => null)) as { ok: boolean; error?: string } | null;
      if (!r.ok || !j?.ok) throw new Error(j?.error ?? `error ${r.status}`);
    } catch (e) {
      mark(!on);
      toast.error(`The tick was not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const all = answer?.plants ?? [];
  const done = all.filter((p) => p.taken);
  const plants = all.filter((p) => !p.taken);
  const taken = new Set(done.map((p) => p.name));
  const none = plants.filter((p) => p.have === "none").length;
  const moved = answer ? lyFrom(here, answer.from, 0) : 0;
  // The rows move with the ship; which place is the nearest was settled where the search was made.
  const away = (p: PhotoPlace) => lyFrom(here, p, p.distanceLy);
  const rows = (list: readonly PhotoPlant[]) =>
    list.map((p) => <PlantRows key={p.id} plant={p} away={away} closePopup={onClose} taken={taken} onTake={(on) => void take(p.id, on)} />);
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
              {done.length ? ` ${done.length} photographed.` : ""}
              {moved != null && moved >= 1 ? ` You are ${fmtLyAway(moved)} from where this was searched.` : ""}
            </span>
          ) : null}
        </div>
        {error ? <EmptyState tone="error">{error}</EmptyState> : null}
        {busy && !answer ? <LoadingNote className="fdb-empty" label="Searching…" /> : null}
        {answer && !all.length ? <EmptyState>Every plant has a photo of its own.</EmptyState> : null}
        {all.length ? (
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
                {rows(plants)}
                {done.length ? (
                  <tr className="photo-plants__head">
                    <td colSpan={7}>Photographed, not in the app yet</td>
                  </tr>
                ) : null}
                {rows(done)}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </div>
  );
}
