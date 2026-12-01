/**
 * The EDDN watch tab (docs/plan-01122026-eddn-watch.md §4b; owner, 2026-12-01: "the EDDN watcher should be openable in
 * a new tab in EDEXO, displaying what we saw until now when running the one we made, but with an option to scan for
 * specific entries and notify on the main screen only when its tab is opened (even if its not clicked)").
 *
 * What the watch has seen since the app started, newest first, in words; a search over it; the switch and status line
 * (the same setting as Options → Notify me); and the tick for alerts on the main screen, which EddnTabAlerts sends
 * while this tab is open. A pop-up when tab view is off.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { NotifySettingsDTO } from "@shared/notices";
import { CopySystemButton } from "../CopySystemButton";
import { withTransition } from "../motion";
import { ModalHead } from "../ui/ModalHead";
import { useModal, useScreenRole } from "../ui/useModal";
import { postSetting } from "../options/postSetting";
import { eddnStatusLine } from "../options/EddnWatchSection";
import { csvFileName, downloadCsv, toCsv } from "../csv";
import { eddnTabStore, useEddnTab } from "./eddnTabStore";
import { fetchEddnFeed, type EddnFeedPage, type EddnFeedRow } from "./eddnFeedClient";

const KIND_TEXT: Record<EddnFeedRow["kind"], string> = { scan: "Scan", signals: "Signals", organic: "Organic", codex: "Codex" };
const LIMIT = 500;

const CSV = [
  { label: "Time (UTC)", value: (r: EddnFeedRow) => r.at },
  { label: "Kind", value: (r: EddnFeedRow) => KIND_TEXT[r.kind] },
  { label: "What", value: (r: EddnFeedRow) => r.text },
  { label: "System", value: (r: EddnFeedRow) => r.system },
  { label: "Body", value: (r: EddnFeedRow) => r.body },
  { label: "Light years from you", value: (r: EddnFeedRow) => r.distanceLy },
  { label: "Uploaded with", value: (r: EddnFeedRow) => r.software },
];

export function EddnWatchScreen({ onClose }: { onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const tab = useEddnTab();
  const [draft, setDraft] = useState(tab.query);
  const [page, setPage] = useState<EddnFeedPage | null>(null);
  const [settings, setSettings] = useState<NotifySettingsDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const pageRef = useRef<EddnFeedPage | null>(null);
  pageRef.current = page;

  // The search, from the start, and then what came since every 3 s (new rows on top, at most LIMIT kept here).
  useEffect(() => {
    let alive = true;
    let last = 0;
    const load = async (fresh: boolean) => {
      const p = await fetchEddnFeed(tab.query, fresh ? 0 : last);
      if (!alive || !p) return;
      last = p.last;
      if (fresh || !pageRef.current) setPage(p);
      else
        setPage({
          ...p,
          rows: [...p.rows, ...pageRef.current.rows].slice(0, LIMIT),
          matched: pageRef.current.matched + p.matched,
        });
    };
    void load(true);
    const t = setInterval(() => void load(false), 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [tab.query]);

  // The switch and the status line: the same setting as Options → Notify me.
  useEffect(() => {
    let alive = true;
    const load = () =>
      void fetch("/api/settings/notify")
        .then((r) => (r.ok ? r.json() : null))
        .then((j: NotifySettingsDTO | null) => {
          if (alive && j?.prefs) setSettings(j);
        })
        .catch(() => {
          /* the line stays as it was */
        });
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const on = settings?.prefs.eddnWatch?.on ?? false;
  const switchOn = useCallback((v: boolean) => {
    setBusy(true);
    void postSetting("/api/settings/notify", { eddnWatch: { on: v } })
      .then((r) => {
        if (r.ok && (r as unknown as NotifySettingsDTO).prefs) setSettings(r as unknown as NotifySettingsDTO);
      })
      .finally(() => setBusy(false));
  }, []);
  const search = () => eddnTabStore.set({ query: draft.trim() });

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        className="modal-panel modal-panel--eddn"
        {...screenRole}
        aria-labelledby="eddn-watch-title"
        onClick={(e) => e.stopPropagation()}
      >
        <ModalHead
          title="EDDN watch"
          titleId="eddn-watch-title"
          onClose={onClose}
          helpTitle="What the EDDN watch shows"
          help={
            <>
              <p>
                Other commanders&apos; tools upload what they scan to EDDN, the game&apos;s shared relay. While the watch
                is on, this tab lists what it has heard since the app started (the last 20,000: about forty minutes),
                newest first: scans, signals, organic scans and codex entries, with the distance from you.
              </p>
              <p>
                Search for one or more things, separated by commas (&quot;Helium gas giant, Wolf-Rayet, Brain Tree&quot;
                or a system&apos;s name). Tick the alerts and a new match pops up on the main screen while this tab is
                open, in front or not; close the tab and they stop. Your rules in Options → Notify me go to the bell as
                before. It only reads: nothing about you is sent.
              </p>
            </>
          }
          tools={
            page && page.rows.length ? (
              <button
                type="button"
                className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm"
                onClick={() => downloadCsv(csvFileName("EDDN watch"), toCsv(page.rows, CSV))}
              >
                Export CSV
              </button>
            ) : null
          }
        />
        <div className="modal-body modal-body--eddn">
          <div className="eddn-tab__bar">
            <label className="options-toggle">
              <input type="checkbox" checked={on} disabled={busy || !settings} onChange={(ev) => switchOn(ev.target.checked)} />
              <span>Watch EDDN</span>
            </label>
            <span className="dim tiny" role="status">
              {eddnStatusLine(settings?.eddn)}
            </span>
          </div>
          <div className="eddn-tab__bar">
            <input
              type="search"
              className="my-exo-search-input eddn-tab__search"
              placeholder="Search: Helium gas giant, Wolf-Rayet, Brain Tree, a system…"
              aria-label="Search what was seen"
              value={draft}
              maxLength={300}
              onChange={(ev) => setDraft(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter") search();
              }}
              onBlur={search}
            />
            <label className="options-toggle" title="A toast on the main screen for each new match, while this tab is open">
              <input
                type="checkbox"
                checked={tab.alerts}
                disabled={!tab.query}
                onChange={(ev) => eddnTabStore.set({ alerts: ev.target.checked })}
              />
              <span>Alert me on the main screen while this tab is open</span>
            </label>
          </div>
          <p className="dim tiny">
            {!page
              ? "Reading…"
              : page.held === 0
                ? on
                  ? "Nothing heard yet."
                  : "The watch is off: switch it on to start listening."
                : `${page.held.toLocaleString("en-US")} heard since ${page.since?.slice(11, 16) ?? "?"} UTC${tab.query ? ` · ${page.matched.toLocaleString("en-US")} match “${tab.query}”` : ""}${page.rows.length < (tab.query ? page.matched : page.held) ? ` · newest ${page.rows.length.toLocaleString("en-US")} shown` : ""}`}
          </p>
          {page && page.rows.length ? (
            <div className="eddn-tab__list" role="table" aria-label="What the EDDN watch heard">
              {page.rows.map((r) => (
                <div key={r.seq} className="eddn-tab__row" role="row">
                  <span className="dim tiny" role="cell">
                    {r.at.slice(11, 19)}
                  </span>
                  <span className={`eddn-tab__kind eddn-tab__kind--${r.kind}`} role="cell">
                    {KIND_TEXT[r.kind]}
                  </span>
                  <span role="cell">{r.text}</span>
                  <span role="cell" className="eddn-tab__where">
                    {r.body ?? r.system ?? "—"}
                    {r.system ? <CopySystemButton system={r.system} /> : null}
                  </span>
                  <span className="dim tiny" role="cell">
                    {r.distanceLy != null ? `${Math.round(r.distanceLy).toLocaleString("en-US")} ly` : ""}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
