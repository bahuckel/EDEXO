/**
 * Carriers & Stations (R4, owner 2026-10-23; "Carriers" before): fleet carriers from EDAstro, stations from the
 * station index, and Find Tritium, as three tabs (CarriersStations.tsx). The galaxy map has the same tabs as a drawer.
 * Each list is empty until asked; once fetched, the server keeps it current (dataAutoRefresh.ts).
 */
import { withTransition } from "./motion";
import { useModal, useScreenRole } from "./ui/useModal";
import { X } from "lucide-react";
import {
  CARRIERS_STATIONS_TITLE,
  CarriersStationsBody,
  CarriersStationsTabs,
  useCarriersStationsTab,
} from "./CarriersStations";

export function CarriersModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const [tab, setTab] = useCarriersStationsTab();
  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        className="modal-panel fdb-panel"
        {...screenRole}
        aria-label={CARRIERS_STATIONS_TITLE}
        onClick={(ev) => ev.stopPropagation()}
      >
        <header className="fdb-head">
          <div>
            <h2 className="fdb-title">{CARRIERS_STATIONS_TITLE}</h2>
            <CarriersStationsTabs tab={tab} setTab={setTab} />
            <p className="dim fdb-sub" hidden={tab !== "carriers"}>
              Fleet carriers near you, from{" "}
              <a className="carriers-source-link" href="https://edastro.com" target="_blank" rel="noreferrer">
                EDAstro
              </a>
              . Positions are <strong>last sightings</strong>, not live — a carrier is only reported when
              someone aboard it is running a journal uploader.
            </p>
          </div>
          <button type="button" className="modal-close" onClick={() => withTransition(onClose)} aria-label="Close">
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </header>
        <CarriersStationsBody tab={tab} closePopup={onClose} />
      </div>
    </div>
  );
}
