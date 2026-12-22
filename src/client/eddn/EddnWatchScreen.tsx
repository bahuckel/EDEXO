/**
 * The EDDN watch tab (docs/plan-01122026-eddn-watch.md §4b; rebuilt for 1.4.4, plan-1.4.4-optimization.md §10d).
 *
 * Owner, 2026-12-04: "The idea was not to save everything scanned, only specific things with filters, like
 * exobiology above X amount, specific star or planet types, GGGs, helium giants ... Including first discoveries of a
 * new codex entry ... I want something very similar to [the EDDN bio collector] in a tab." So the tab is the
 * collector (server/eddn/collector.ts): Kept (what his rules kept), Live (what it did lately, what the relay carries),
 * Rules (keep / drop, Test, ring the bell), Codex (the ledger, new in region), Scoreboard (points per app); and the
 * 1.4.3 list of everything heard, with its search and main-screen alerts, last.
 *
 * The switch and status line are the same setting as Options → Notify me. A pop-up when tab view is off.
 */
import { useCallback, useEffect, useState } from "react";
import type { NotifySettingsDTO } from "@shared/notices";
import type { EddnCollectStatusDTO } from "@shared/eddnCollect";
import { withTransition } from "../motion";
import { ModalHead } from "../ui/ModalHead";
import { useModal, useScreenRole } from "../ui/useModal";
import { tabListKeyDown } from "../ui/Tabs";
import { postSetting } from "../options/postSetting";
import { eddnStatusLine } from "../options/EddnWatchSection";
import { eddnTabStore, useEddnTab, type EddnTabView } from "./eddnTabStore";
import { eddnCollect } from "./eddnCollectClient";
import { EddnHeardView } from "./EddnHeardView";
import { EddnKeptView } from "./EddnKeptView";
import { EddnLiveView } from "./EddnLiveView";
import { EddnRulesView } from "./EddnRulesView";
import { EddnCodexView } from "./EddnCodexView";
import { EddnScoreView } from "./EddnScoreView";
import { useTabInFront } from "../tabs/TabHost";

const VIEWS: readonly [EddnTabView, string][] = [
  ["kept", "Kept"],
  ["live", "Live"],
  ["rules", "Rules"],
  ["codex", "Codex"],
  ["score", "Scoreboard"],
  ["heard", "Everything heard"],
];

export function EddnWatchScreen({ onClose }: { onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const inFront = useTabInFront();
  const screenRole = useScreenRole();
  const tab = useEddnTab();
  const [settings, setSettings] = useState<NotifySettingsDTO | null>(null);
  const [status, setStatus] = useState<EddnCollectStatusDTO | null>(null);
  const [busy, setBusy] = useState(false);

  // The switch and the status line: the same setting as Options → Notify me.
  useEffect(() => {
    if (!inFront) return;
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
  }, [inFront]);

  // The collector's counters and rules (Kept's rule filter, Live, the tab counts).
  const loadStatus = useCallback(() => {
    void eddnCollect.status().then((s) => {
      if (s && Array.isArray(s.rules)) setStatus(s);
    });
  }, []);
  useEffect(() => {
    if (!inFront) return;
    loadStatus();
    const t = setInterval(loadStatus, 3000);
    return () => clearInterval(t);
  }, [inFront, loadStatus]);

  const on = settings?.prefs.eddnWatch?.on ?? false;
  const switchOn = useCallback((v: boolean) => {
    setBusy(true);
    void postSetting("/api/settings/notify", { eddnWatch: { on: v } })
      .then((r) => {
        if (r.ok && (r as unknown as NotifySettingsDTO).prefs) setSettings(r as unknown as NotifySettingsDTO);
      })
      .finally(() => setBusy(false));
  }, []);

  const count = (v: EddnTabView): number | null =>
    !status ? null : v === "kept" ? status.kept : v === "rules" ? status.rules.filter((r) => r.enabled).length : v === "codex" ? status.codexRows : null;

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
          helpTitle="What the EDDN watch does"
          help={
            <>
              <p>
                Other commanders&apos; tools upload what they scan to EDDN, the game&apos;s shared relay. While the watch
                is on, every body it hears of goes through your rules: <b>Kept</b> lists what a keep rule wanted (and no
                drop rule refused), updated as more news of it comes: its signals, the genera of a map, each species
                confirmed by an organic scan or a codex entry. Exobiology value adds up the confirmed species, five
                times as much while the first footfall is still free.
              </p>
              <p>
                <b>Rules</b>: what to keep (exobiology above an amount, planet or star types, green or helium gas
                giants, codex entries new in their region, anything the fields cover), what to keep out, and which ring
                the bell. <b>Codex</b> lists every codex entry heard, marking the first in its region.{" "}
                <b>Scoreboard</b> gives points per uploading app. <b>Everything heard</b> is the plain list since the
                app started, with a search and alerts on the main screen while this tab is open.
              </p>
              <p>It only reads: nothing about you is sent. What it keeps stays on this PC.</p>
            </>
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
          <div className="eddn-tab__views" role="tablist" aria-label="EDDN watch views" onKeyDown={(ev) => tabListKeyDown(ev, { follow: true })}>
            {VIEWS.map(([v, label]) => {
              const n = count(v);
              return (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={tab.view === v}
                  tabIndex={tab.view === v ? 0 : -1}
                  className={`disc-tab${tab.view === v ? " disc-tab--on" : ""}`}
                  onClick={() => eddnTabStore.set({ view: v })}
                >
                  {label}
                  {n != null ? <span className="dim tiny"> {n.toLocaleString("en-US")}</span> : null}
                </button>
              );
            })}
          </div>
          <div role="tabpanel" className="eddn-tab__panel">
            {tab.view === "kept" ? (
              <EddnKeptView status={status} />
            ) : tab.view === "live" ? (
              <EddnLiveView status={status} on={on} />
            ) : tab.view === "rules" ? (
              <EddnRulesView onChanged={loadStatus} />
            ) : tab.view === "codex" ? (
              <EddnCodexView />
            ) : tab.view === "score" ? (
              <EddnScoreView />
            ) : (
              <EddnHeardView on={on} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
