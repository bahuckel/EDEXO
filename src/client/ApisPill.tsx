/**
 * The header's APIs light (owner 2026-12-12: "make another of these windows for the APIs, clicking it shows the
 * current APIs EDEXO uses to send/receive data"). Beside Live and FDev: green while every service EDEXO uses answered
 * its last call, red when one failed it (or EDEXO-API is not answering). Clicking opens the list: what EDEXO asks each
 * service for and what it sends where, whether that is on, and this session's calls (apiActivity.ts, GET /api/apis).
 */
import { useEffect, useState } from "react";
import type { AppSnapshot } from "@shared/types";
import {
  API_SERVICES,
  apiDirectionFailing,
  type ApiActivityDTO,
  type ApiActivityRow,
  type ApiDirectionStats,
  type ApiService,
} from "@shared/apiServices";
import { Popover } from "./ui/Popover";
import { useFdevServerStatus, type FdevServerStatusDisplay } from "./useFdevServerStatus";
import { OptionsLink } from "./options/OptionsLink";

/** The light's own look once a minute; every 5 s while the list is open. */
const POLL_MS = 60_000;
const POLL_OPEN_MS = 5_000;

type Tone = "ok" | "err" | "off" | "idle";
type Line = { tone: Tone; text: string };

function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/** This session's calls in one direction, as a status line. */
function activityLine(d: ApiDirectionStats | undefined, now: number, verb: { done: string; none: string }): Line {
  if (!d || d.ok + d.failed === 0) return { tone: "idle", text: verb.none };
  if (apiDirectionFailing(d))
    return {
      tone: "err",
      text: `Last call failed ${ago(d.lastErrAt!, now)} (${d.lastError ?? "error"})${d.ok ? `; ${plural(d.ok, verb.done)} before` : ""}`,
    };
  const fails = d.failed ? `, ${plural(d.failed, "failed call")}` : "";
  return { tone: "ok", text: `${plural(d.ok, verb.done)}${fails}; last ${ago(d.lastOkAt!, now)}` };
}

/** Whether sending to this service is switched on (Options → Online data), when EDEXO sends to it at all. */
function sendSwitch(id: ApiService["id"], snap: AppSnapshot): boolean | null {
  switch (id) {
    case "eddn":
      return !!snap.eddnUpload?.enabled;
    case "edexo-api":
      return !!snap.edexoApiUpload?.enabled;
    case "edsm":
      return !!snap.edsmUpload?.enabled;
    case "canonn":
      return !!snap.canonnUpload?.enabled;
    case "inara":
      return !!snap.inaraUpload?.enabled;
    default:
      return null;
  }
}

function receiveLine(
  s: ApiService,
  row: ApiActivityRow | undefined,
  snap: AppSnapshot,
  now: number,
  fdev: FdevServerStatusDisplay | null,
): Line {
  const asked = activityLine(row?.received, now, { done: "answer", none: "Not asked yet this session" });
  // The game servers' own status (the FDev pill until 2026-12-12): red while they are not Good.
  if (s.id === "frontier" && fdev && fdev.statusText !== "Checking…") {
    const servers = `Game servers: ${fdev.statusText}${fdev.fromEdsm ? " (via EDSM)" : ""}`;
    return fdev.healthy ? { tone: asked.tone, text: `${servers}. ${asked.text}` } : { tone: "err", text: `${servers}. ${asked.text}` };
  }
  if (s.id === "edsm" && snap.lookups?.edsm === false) return { tone: "off", text: "Not asked: switched off in Options → Online data" };
  if (s.id !== "edexo-api") return asked;
  const mode = snap.lookups?.mode ?? "api-then-others";
  const edsm = snap.lookups?.edsm !== false;
  const beside = [mode === "api-only" ? "" : "Spansh", edsm ? "EDSM" : ""].filter(Boolean);
  if (mode === "others-only") return { tone: "off", text: "Not asked: switched off in Options → Online data" };
  if (snap.edexoApiUpload?.down)
    return { tone: "err", text: `Not answering right now; ${edsm ? "Spansh and EDSM answer" : "Spansh answers"} meanwhile (asked again every 2 min)` };
  const fronts = Object.entries(snap.lookups?.fronts ?? {});
  const thin = fronts.filter(([, v]) => v === "thin").map(([k]) => k);
  const off = fronts.filter(([, v]) => v === "off").map(([k]) => k);
  const where = row?.local ? "Your PC's own service answers (owner tools). " : "";
  const notes = [thin.length ? `Still thin: ${thin.join(", ")}` : "", off.length ? `Not served yet: ${off.join(", ")}` : ""].filter(Boolean);
  return { tone: asked.tone, text: `${where}${asked.text}${notes.length ? `. ${notes.join("; ")}${beside.length ? ` (${beside.join(" and ")} fill${beside.length > 1 ? "" : "s"} in)` : ""}` : ""}` };
}

function sendLine(s: ApiService, row: ApiActivityRow | undefined, snap: AppSnapshot, now: number): Line {
  const on = sendSwitch(s.id, snap);
  // Grey, not red: the look-up row carries the red. Events wait in the queue and go when it is back.
  if (s.id === "edexo-api" && snap.edexoApiUpload?.down)
    return snap.edexoApiUpload.switchOn
      ? {
          tone: "off",
          text: `Not answering right now: ${snap.edexoApiUpload.pending ? plural(snap.edexoApiUpload.pending, "event") : "your events"} wait and go when it is back`,
        }
      : { tone: "off", text: "Off (Options → Online data); not answering right now" };
  if (on === false) return { tone: "off", text: "Off (Options → Online data)" };
  // It answers a key it does not take with "all well" on the outside; what it says is what counts.
  if (s.id === "inara" && snap.inaraUpload?.error) return { tone: "err", text: snap.inaraUpload.error };
  const line = activityLine(row?.sent, now, { done: "call", none: "On; nothing sent yet this session" });
  const pending = s.id === "edexo-api" && snap.edexoApiUpload?.pending ? `; ${plural(snap.edexoApiUpload.pending, "event")} waiting` : "";
  // What becomes of a failed send: kept for EDSM and EDEXO-API (edsmCatchUp, edexoApiUploader), three tries for EDDN.
  const again =
    line.tone !== "err"
      ? ""
      : s.id === "edsm"
        ? ". The next run sends it again from where it stopped"
        : s.id === "edexo-api"
          ? ". Kept and tried again"
          : s.id === "eddn"
            ? ". Tried twice more at most, then dropped"
            : "";
  return { ...line, text: `${line.text}${pending}${again}` };
}

/** Red when anything in use is failing; grey until the first answer from the server. */
export function apisLightTone(
  activity: ApiActivityDTO | null,
  snap: AppSnapshot,
  fdev: FdevServerStatusDisplay | null = null,
): "ok" | "err" | "pending" {
  if (!activity) return "pending";
  const now = activity.at;
  for (const s of API_SERVICES) {
    const row = activity.services.find((r) => r.id === s.id);
    if (s.receives && receiveLine(s, row, snap, now, fdev).tone === "err") return "err";
    if (s.sends && sendLine(s, row, snap, now).tone === "err") return "err";
  }
  return "ok";
}

export function ApisPill({ snap }: { snap: AppSnapshot }) {
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState<ApiActivityDTO | null>(null);
  const fdev = useFdevServerStatus();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const r = await fetch("/api/apis");
        if (!r.ok) return;
        const j = (await r.json()) as ApiActivityDTO;
        if (!cancelled && j && Array.isArray(j.services)) setActivity(j);
      } catch {
        /* the next tick asks again */
      }
    };
    void load();
    const t = setInterval(() => void load(), open ? POLL_OPEN_MS : POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [open]);

  const tone = apisLightTone(activity, snap, fdev);
  const now = activity?.at ?? Date.now();
  const rows = (dir: "receives" | "sends") =>
    API_SERVICES.filter((s) => s[dir] && (s.id !== "inara" || snap.inaraUpload?.available)).map((s) => {
      const row = activity?.services.find((r) => r.id === s.id);
      const line = dir === "receives" ? receiveLine(s, row, snap, now, fdev) : sendLine(s, row, snap, now);
      // Its last calls in this direction (owner 2026-12-12: "I have no idea why we are still using it").
      const calls = (row?.recent ?? []).filter((c) => c.sends === (dir === "sends")).slice(0, 5);
      return (
        <li key={`${dir}-${s.id}`} className={`apis-row apis-row--${line.tone}`} data-testid={`apis-${dir}-${s.id}`}>
          <span className="apis-row__dot" aria-hidden />
          <div className="apis-row__body">
            <div className="apis-row__head">
              <span className="apis-row__name">{s.name}</span>
              <span className="apis-row__host">{row?.local && s.id === "edexo-api" ? "127.0.0.1 (this PC)" : s.hosts[0]}</span>
            </div>
            <div className="apis-row__what">{s[dir]}</div>
            <div className="apis-row__state">{line.text}</div>
            {calls.length ? (
              <details className="apis-row__calls">
                <summary>Last {calls.length === 1 ? "call" : `${calls.length} calls`}</summary>
                <ul>
                  {calls.map((c, i) => (
                    <li key={i} className={c.error ? "apis-call--err" : undefined}>
                      <span className="apis-call__when">{ago(c.at, now)}</span> {c.method} {c.path}{" "}
                      <span className="apis-call__result">{c.error ?? c.status}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </li>
      );
    });

  return (
    <div className="appbar-status apis-pill">
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Online services"
        className="exo-data-alerts-popover apis-panel"
        align="end"
        trigger={
          <button
            type="button"
            className={`appbar-dot appbar-dot--button appbar-dot--${tone}`}
            aria-label={`Online services: ${tone === "err" ? "one is failing" : tone === "ok" ? "answering" : "checking"}`}
            title={
              tone === "err"
                ? "A service EDEXO uses failed its last call: click for the list"
                : "Online services EDEXO asks and sends to: click for the list"
            }
            data-testid="apis-pill"
          >
            <span className="top-live-dot" aria-hidden />
            <span className="appbar-dot-text appbar-dot-text--compact">APIs</span>
          </button>
        }
      >
        <div className="notices-group__head">
          <span className="notices-group__title">Online services</span>
          <span className="dim tiny">this session</span>
        </div>
        <p className="dim tiny apis-panel__intro">
          What EDEXO asks for and sends, and where. Sending is always your choice in{" "}
          <OptionsLink to="online" />.
        </p>
        {!activity ? <p className="dim tiny">Asking EDEXO&hellip;</p> : null}
        <div className="apis-group__title">EDEXO asks</div>
        <ul className="apis-list">{rows("receives")}</ul>
        <div className="apis-group__title">EDEXO sends</div>
        <ul className="apis-list">{rows("sends")}</ul>
      </Popover>
    </div>
  );
}
