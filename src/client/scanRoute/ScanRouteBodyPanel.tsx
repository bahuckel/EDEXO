/**
 * The clicked body's details beside the Scan route (owner 2026-12-23): the System map's own side panel (DetailBody),
 * for whichever system the route shows, with what the route says of the body on top.
 */
import { useEffect, useRef, useState } from "react";
import type { ScanRouteBodyDTO } from "@shared/dto/routeSystem.js";
import type { SystemMapBodyDetailDTO } from "@shared/types";
import { DetailBody } from "../PlanetQuickFactsPopup";
import { jsonOrNull } from "../http";
import { POLL_MS } from "./scanRouteSettings";
import { ScanRouteFacts } from "./ScanRouteFacts";

export function ScanRouteBodyPanel({
  addr,
  name,
  body,
  bodyTab,
  onClose,
}: {
  /** The system shown, as the view gives it. */
  addr: string;
  name: string;
  body: ScanRouteBodyDTO;
  /** Opens the body's Exobiology tab; absent for a body without one (only the system in view has them). */
  bodyTab?: (bodyKey: string) => void;
  onClose: () => void;
}) {
  const key = `${addr}:${body.id}`;
  const [shown, setShown] = useState<{ key: string; detail: SystemMapBodyDetailDTO | null; failed?: boolean } | null>(null);
  const box = useRef<HTMLElement>(null);
  // Read again every few seconds while it shows: a scan, a mapping or a giant's colours come in as they do on the map.
  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ addr, name, body: String(body.id) });
    const load = () =>
      fetch(`/api/scan-route/body?${q}`)
        .then(jsonOrNull<{ detail: SystemMapBodyDetailDTO | null }>)
        .then((d) => {
          if (live) setShown((was) => (d ? { key, detail: d.detail } : was?.key === key ? was : { key, detail: null, failed: true }));
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && box.current?.offsetParent) void load();
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [addr, name, body.id, key]);
  // Another body: from its top, not from where the last one was scrolled to.
  useEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [key]);

  const now = shown?.key === key ? shown : null;
  return (
    <aside className="scan-route__detail" ref={box} aria-label="Selected body">
      <div className="scan-route__detail-head">
        <span>
          <ScanRouteFacts body={body} values={false} />
        </span>
        <button type="button" onClick={onClose} aria-label="Close the body's details" title="Close (or click the body again)">
          ×
        </button>
      </div>
      {now?.detail ? (
        <DetailBody detail={now.detail} onGoToBioBody={bodyTab} />
      ) : (
        <p className="scan-route__note">{!now ? "Loading…" : now.failed ? "Could not load this body." : "Nothing more is known of this body yet."}</p>
      )}
    </aside>
  );
}
