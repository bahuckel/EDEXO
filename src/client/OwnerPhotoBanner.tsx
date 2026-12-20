/**
 * The owner's photo targets on the main screen (owner 2026-12-05: "I would like to have a in-system notification on the
 * main screen if I scan a gas giant that I need to take a photo of. Something more visible than that hidden setting
 * inside of options, so I can just fly around and take photos when I get notified"). His exe only: the route answers
 * 404 elsewhere and nothing renders. The gas giants in the system he is in that are worth a System map photo
 * (server/ownerPhotoTargets.ts), each with "Shot ✓" to take it off the list once photographed (kept on this PC).
 */
import { useCallback, useEffect, useState } from "react";
import type { PhotoTargetsReport } from "@shared/ownerPhotoTargets";
import { sendJson } from "./http";

const DONE_KEY = "edexo.ownerPhotosShot";

function readDone(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

const shortClass = (c: string) => c.replace(/^Sudarsky class (\w+) gas giant$/i, "Class $1").replace(/ gas giant$/i, "");

export function OwnerPhotoBanner({ systemAddress, scans }: { systemAddress: number | null; scans: number }) {
  const [r, setR] = useState<PhotoTargetsReport | null>(null);
  const [off, setOff] = useState(false);
  const [done, setDone] = useState<Set<string>>(readDone);
  const load = useCallback(async () => {
    try {
      // `banner`: with the photo alerts off the server answers 404 at once, and the banner stops asking.
      const res = await fetch("/api/owner/photo-targets?banner=1");
      if (res.status === 404 || res.status === 403) {
        setOff(true);
        return;
      }
      if (res.ok) {
        const j = (await res.json()) as PhotoTargetsReport | { ok: false };
        if (j.ok) setR(j);
      }
    } catch {
      /* the next tick */
    }
  }, []);
  // Again on a jump or a new scan, and every 20 s.
  useEffect(() => {
    if (off) return;
    void load();
  }, [systemAddress, scans, off, load]);
  useEffect(() => {
    if (off) return;
    const t = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(t);
  }, [off, load]);
  if (off || !r) return null;
  const rows = r.rows.filter((x) => x.here && !done.has(x.body));
  if (!rows.length) return null;
  const shot = (body: string) => {
    const next = new Set(done);
    next.add(body);
    setDone(next);
    try {
      localStorage.setItem(DONE_KEY, JSON.stringify([...next].slice(-2000)));
    } catch {
      /* private mode: this session only */
    }
  };
  return (
    <div className="owner-photo-banner" role="status" aria-label="Gas giants worth a photo here">
      <span className="owner-photo-banner__head">
        📷 Photo{rows.length === 1 ? "" : "s"} here{r.lowHelium ? " · low-helium boxel" : ""}
        {r.nudgeTest ? (
          <>
            {` · nudge test (${r.classII} class II scanned in this boxel)`}
            <button
              type="button"
              className="owner-photo-banner__done"
              title="Stop listing every class II gas giant (Options › Research turns it on again)"
              onClick={() =>
                void sendJson("/api/owner/nudge-test", { on: false })
                  .then(() => load())
                  .catch(() => undefined)
              }
            >
              Nudge test off
            </button>
          </>
        ) : null}
      </span>
      <ul className="owner-photo-banner__list">
        {rows.map((x) => (
          <li key={x.body}>
            <b>
              {x.priority === 1 ? "★ " : x.priority === 3 ? "🎲 " : ""}
              {x.body.startsWith(x.system) ? x.body.slice(x.system.length).trim() || x.body : x.body}
            </b>{" "}
            {shortClass(x.cls)}
            {x.tempK != null ? ` ${x.tempK} K` : ""}
            {x.distLs != null ? ` · ${x.distLs.toLocaleString("en-US")} ls` : ""}
            <span className="dim"> · {x.why}</span>{" "}
            <button type="button" className="owner-photo-banner__done" title="Photographed: take it off the list" onClick={() => shot(x.body)}>
              Shot ✓
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
