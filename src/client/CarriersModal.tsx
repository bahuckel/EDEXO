/**
 * Carriers & Stations (R4, owner 2026-10-23; "Carriers" before): fleet carriers from EDAstro, stations from the
 * station index, Looking for and Find Tritium, as tabs (CarriersStations.tsx). The galaxy map has the same tabs as a drawer.
 * Each list is empty until asked; once fetched, the server keeps it current (dataAutoRefresh.ts).
 */
import { useEffect, useState } from "react";
import { LookAround, type Place } from "./LookAround";
import { withTransition } from "./motion";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import {
  CARRIERS_STATIONS_TITLE,
  CarriersStationsBody,
  CarriersStationsTabs,
  useCarriersStationsTab,
} from "./CarriersStations";

/** The system looked around, kept while EDEXO runs: a start always begins at the ship. */
let keptPlace: Place | null = null;

export function CarriersModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const [tab, setTab] = useCarriersStationsTab();
  const [place, setPlace] = useState(keptPlace);
  useEffect(() => {
    keptPlace = place;
  }, [place]);
  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        className="modal-panel fdb-panel"
        {...screenRole}
        aria-label={CARRIERS_STATIONS_TITLE}
        onClick={(ev) => ev.stopPropagation()}
      >
        <ModalHead
          title={CARRIERS_STATIONS_TITLE}
          onClose={onClose}
          helpTitle="Where these come from"
          help={
            tab === "carriers" ? (
              <p>
                Fleet carriers near you, or near the system you look around, from{" "}
                <a className="carriers-source-link" href="https://edastro.com" target="_blank" rel="noreferrer">
                  EDAstro
                </a>
                . Positions are <strong>last sightings</strong>, not live — a carrier is only reported when
                someone aboard it is running a journal uploader.
              </p>
            ) : null
          }
        />
        <CarriersStationsTabs tab={tab} setTab={setTab} />
        <LookAround place={place} setPlace={setPlace} />
        <CarriersStationsBody tab={tab} closePopup={onClose} from={place} />
      </div>
    </div>
  );
}
