/**
 * Options › Online data: every service EDEXO exchanges data with, one row each, a Receive and a Send box in two columns.
 * What becomes of the commander's name stands in the row itself, before anything is ticked; the rest is behind the
 * row's arrow, with EDSM's key and catch-up.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { AppSnapshot } from "@shared/types";
import type { NotifySettingsDTO } from "@shared/notices";
import { isThisPc } from "../thisPc";
import { EdsmSettings } from "./EdsmPanels";
import { InaraKey } from "./InaraKey";
import { asked, frontsLine, modeOf, type LookupMode } from "./LookupPanel";
import { OptionGroup } from "./OptionParts";
import { postSetting } from "./postSetting";
import { ONLINE_SERVICES, sendTally, type OnlineServiceId, type OnlineServiceText } from "./UploadPanels";

interface Box {
  on: boolean;
  disabled?: boolean;
  /** Why it cannot be changed, or what it is tied to. */
  title?: string;
  set: (on: boolean) => Promise<{ ok: boolean; error?: string }> | void;
}

const enable = (route: string) => (enabled: boolean) => postSetting(route, { enabled });

function Cell({ what, service, box, busy, run }: { what: "Receive" | "Send"; service: OnlineServiceText; box: Box | null; busy: boolean; run: (r: ReturnType<Box["set"]>) => void }) {
  if (!box)
    return (
      <span className="opt-svc__cell opt-svc__cell--none" title={what === "Send" ? `EDEXO sends nothing to ${service.name}` : `EDEXO asks ${service.name} for nothing`}>
        –
      </span>
    );
  return (
    <label className="opt-svc__cell" title={box.title}>
      <input
        type="checkbox"
        aria-label={what === "Send" ? `Send to ${service.name}` : `Receive from ${service.name}`}
        data-testid={`${what.toLowerCase()}-${service.id}`}
        checked={box.on}
        disabled={busy || box.disabled}
        onChange={(ev) => run(box.set(ev.target.checked))}
      />
      <span className="opt-svc__what">{what}</span>
    </label>
  );
}

function ServiceRow({
  service,
  receive,
  send,
  tag,
  lines,
  open,
  onToggle,
  children,
}: {
  service: OnlineServiceText;
  receive: Box | null;
  send: Box | null;
  /** A state worth a label beside the name ("Not answering"). */
  tag?: string | null;
  /** Short lines under the row: this session's count, what is missing. */
  lines: (ReactNode | null)[];
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = (r: ReturnType<Box["set"]>) => {
    if (!r) return;
    setBusy(true);
    setMsg(null);
    void r
      .then((j) => {
        if (!j.ok) setMsg(j.error ?? "Could not change the setting.");
      })
      .finally(() => setBusy(false));
  };
  const moreId = `opt-svc-${service.id}`;
  return (
    <li className="opt-svc" data-testid={`service-${service.id}`}>
      <div className="opt-svc__row">
        <button type="button" className={`opt-svc__name${open ? " opt-svc__name--open" : ""}`} aria-expanded={open} aria-controls={moreId} onClick={onToggle}>
          <span className="opt-more__chevron" aria-hidden="true" />
          <span className="opt-row__label">{service.name}</span>
          {tag ? <span className="options-soon-tag">{tag}</span> : null}
        </button>
        <Cell what="Receive" service={service} box={receive} busy={busy} run={run} />
        <Cell what="Send" service={service} box={send} busy={busy} run={run} />
      </div>
      <p className="opt-svc__line">{service.line}</p>
      {lines.map((l, i) => (l ? <p key={i} className="opt-svc__line dim">{l}</p> : null))}
      {msg ? <p className="warn tiny">{msg}</p> : null}
      {open ? (
        <div id={moreId} className="opt-svc__more">
          {children}
          <div className="fold-help">{service.more}</div>
        </div>
      ) : null}
    </li>
  );
}

export function OnlineServices({ snap }: { snap: AppSnapshot }) {
  const [open, setOpen] = useState<OnlineServiceId | null>(null);
  const [watch, setWatch] = useState<boolean | null>(null);
  const pc = isThisPc();
  // The EDDN watch belongs to the PC's notices; a phone neither shows nor changes it.
  useEffect(() => {
    if (!pc) return;
    let alive = true;
    void fetch("/api/settings/notify")
      .then((r) => (r.ok ? (r.json() as Promise<NotifySettingsDTO>) : null))
      .then((j) => {
        if (alive && j?.prefs) setWatch(j.prefs.eddnWatch?.on === true);
      })
      .catch(() => {
        /* its box stays away */
      });
    return () => {
      alive = false;
    };
  }, [pc]);

  const api = snap.edexoApiUpload;
  const down = api.down;
  const mode: LookupMode = snap.lookups?.mode ?? "api-then-others";
  const now = asked(mode);
  const setMode = (m: LookupMode | null) => (m ? postSetting("/api/settings/lookup-mode", { mode: m }) : undefined);
  const last = "EDEXO-API or Spansh: one of the two stays on";
  const { hasKey } = snap.edsmAutoFetch;
  const inara = snap.inaraUpload;

  const boxes: Record<OnlineServiceId, { receive: Box | null; send: Box | null; tag?: string | null; lines: (ReactNode | null)[] }> = {
    "edexo-api": {
      receive: {
        on: now.api,
        disabled: down || !now.spansh,
        title: down ? "EDEXO-API is not answering right now" : !now.spansh ? last : undefined,
        set: (on) => setMode(modeOf(on, now.spansh)),
      },
      send: {
        // While it is not answering `enabled` reads false; the stored switch is what counts here.
        on: api.switchOn ?? api.enabled,
        disabled: down,
        title: down ? "EDEXO-API is not answering right now" : undefined,
        set: enable("/api/settings/edexo-api-upload"),
      },
      tag: down ? "Not answering" : snap.lookups?.local ? "This PC's own service" : null,
      lines: [
        down ? "Asked again every 2 minutes until it is back. Your choice is kept, and what you would send waits." : null,
        frontsLine(snap.lookups, down),
        api.enabled ? sendTally(api) : null,
      ],
    },
    spansh: {
      receive: {
        on: now.spansh,
        disabled: down || !now.api,
        title: down ? "EDEXO-API is not answering: Spansh answers now" : !now.api ? last : undefined,
        set: (on) => setMode(modeOf(now.api, on)),
      },
      send: null,
      lines: [],
    },
    edsm: {
      receive: { on: snap.lookups?.edsm !== false, set: enable("/api/settings/edsm-lookups") },
      send: {
        on: snap.edsmUpload.enabled,
        disabled: snap.edsmUpload.progress?.running === true,
        title: hasKey ? undefined : "Needs your EDSM key",
        set: (on) => {
          if (on && !hasKey) return setOpen("edsm");
          // Send means sending: on from now, while playing too (that has a box of its own under the arrow).
          return enable("/api/settings/edsm-upload")(on).then((r) => (r.ok && on ? enable("/api/settings/edsm-live-upload")(true) : r));
        },
      },
      lines: [
        !hasKey ? (
          <>
            Sending needs your EDSM key:{" "}
            <button type="button" className="opt-link" onClick={() => setOpen("edsm")}>
              add it
            </button>
          </>
        ) : null,
        snap.edsmUpload.enabled && !snap.edsmUpload.live ? "On, for Catch up only: it does not send while you play." : null,
        snap.edsmUpload.progress?.running ? "Catching up on your journals…" : null,
      ],
    },
    inara: {
      receive: null,
      send: {
        on: inara?.enabled === true,
        title: inara?.hasKey ? undefined : "Needs your Inara key",
        set: (on) => (on && !inara?.hasKey ? setOpen("inara") : enable("/api/settings/inara-upload")(on)),
      },
      lines: [
        inara && !inara.hasKey ? (
          <>
            Sending needs your Inara key:{" "}
            <button type="button" className="opt-link" onClick={() => setOpen("inara")}>
              add it
            </button>
          </>
        ) : null,
        inara?.enabled ? inara.error : null,
        inara?.enabled ? sendTally(inara) : null,
      ],
    },
    eddn: {
      receive:
        watch == null
          ? null
          : {
              on: watch,
              title: "The EDDN watch: other commanders' finds, by your rules (Notices)",
              set: (on) =>
                postSetting("/api/settings/notify", { eddnWatch: { on } }).then((r) => {
                  if (r.ok) setWatch(on);
                  return r;
                }),
            },
      send: { on: snap.eddnUpload.enabled, set: enable("/api/settings/eddn-upload") },
      lines: [snap.eddnUpload.enabled ? sendTally(snap.eddnUpload) : null],
    },
    canonn: {
      receive: null,
      send: { on: snap.canonnUpload.enabled, set: enable("/api/settings/canonn-upload") },
      lines: [snap.canonnUpload.enabled ? sendTally(snap.canonnUpload) : null],
    },
  };

  return (
    <OptionGroup
      title="Services"
      help={
        <p>
          <strong>Receive</strong>: EDEXO asks the service about systems you have not scanned yourself.{" "}
          <strong>Send</strong>: it gets what you find, as you play. Nothing is sent to a service whose Send box is empty.
          The arrow beside a name says exactly what goes there. What was asked and sent this session is under{" "}
          <strong>APIs</strong> in the top bar.
        </p>
      }
    >
      <ul className="opt-svcs">
        <li className="opt-svcs__head" aria-hidden="true">
          <span />
          <span>Receive</span>
          <span>Send</span>
        </li>
        {ONLINE_SERVICES.filter((s) => s.id !== "inara" || inara?.available).map((s) => {
          const b = boxes[s.id];
          return (
            <ServiceRow
              key={s.id}
              service={s}
              receive={b.receive}
              send={b.send}
              tag={b.tag}
              lines={b.lines}
              open={open === s.id}
              onToggle={() => setOpen(open === s.id ? null : s.id)}
            >
              {s.id === "edsm" ? <EdsmSettings receive={snap.lookups?.edsm !== false || now.api} fetching={snap.edsmAutoFetch} upload={snap.edsmUpload} /> : null}
              {s.id === "inara" && inara ? <InaraKey inara={inara} /> : null}
            </ServiceRow>
          );
        })}
      </ul>
    </OptionGroup>
  );
}
