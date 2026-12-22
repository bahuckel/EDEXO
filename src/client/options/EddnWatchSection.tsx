/**
 * Options → Notify me → EDDN watch (docs/plan-01122026-eddn-watch.md step 4; owner, 2026-12-01: "integrate the EDDN
 * listener as a toggle-able option in settings for 1.4.3 - custom rules on what to follow and notify you for (GGGs,
 * Helium gas giants, custom codex entries and so on"). The switch with the connection's state, the ready-made rules,
 * his codex rules, the range and the hourly limit, and the last finds (CSV).
 */
import { useEffect, useState } from "react";
import {
  EDDN_CODEX_RULES_MAX,
  EDDN_PER_HOUR_MAX,
  EDDN_PRESETS,
  type EddnCodexRule,
  type EddnFind,
  type EddnWatchPrefsDTO,
} from "@shared/eddnWatchRules";
import type { EddnWatchStatusDTO, NotifySettingsDTO } from "@shared/notices";
import { DraftNumber } from "./DraftNumber";
import { DraftText } from "./CustomRulesEditor";
import { CopySystemButton } from "../CopySystemButton";
import { csvFileName, downloadCsv, toCsv } from "../csv";
import { tabStore } from "../tabs/tabStore";
import { RARE_STAR_SUMMARY } from "@shared/rareStars";

/** What the section saves: any part of the watch's setting; presets one by one. */
export type EddnWatchPatch = Partial<Omit<EddnWatchPrefsDTO, "presets">> & { presets?: Partial<EddnWatchPrefsDTO["presets"]> };

const STATE_TEXT: Record<EddnWatchStatusDTO["state"], string> = {
  off: "off",
  connecting: "connecting…",
  connected: "connected",
  reconnecting: "reconnecting…",
};

/** One line on the connection: state, messages a minute, what was kept. */
export function eddnStatusLine(s: EddnWatchStatusDTO | undefined): string {
  if (!s || !s.on) return "Off: nothing is opened.";
  const kept = s.kept.scan + s.kept.signals + s.kept.organic + s.kept.codex + s.kept.nsp;
  return [
    `EDDN ${STATE_TEXT[s.state]}`,
    s.state === "connected" ? `${s.perMinute.toLocaleString("en-US")} messages a minute` : "",
    `${kept.toLocaleString("en-US")} kept (${s.kept.scan.toLocaleString("en-US")} scans, ${s.kept.signals.toLocaleString("en-US")} signals, ${s.kept.organic} organic, ${s.kept.codex} codex, ${s.kept.nsp} NSP signals)`,
    s.lastError ? `last error: ${s.lastError}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The summary shown while the section is folded. */
export function eddnSummary(p: EddnWatchPrefsDTO): string {
  if (!p.on) return "off";
  const rules =
    EDDN_PRESETS.filter((x) => p.presets[x.key]).length +
    p.codexRules.filter((r) => r.on).length +
    (p.bioMin != null ? 1 : 0) +
    (p.myRules ? 1 : 0);
  return `on · ${rules} rule${rules === 1 ? "" : "s"} · ${p.maxLy == null ? "anywhere" : `within ${p.maxLy.toLocaleString("en-US")} ly`}${p.newOnly ? " · new discoveries only" : ""}`;
}

const FIND_CSV = [
  { label: "Time (UTC)", value: (f: EddnFind) => f.at },
  { label: "Rule", value: (f: EddnFind) => f.label },
  { label: "What", value: (f: EddnFind) => f.why },
  { label: "System", value: (f: EddnFind) => f.system },
  { label: "Body", value: (f: EddnFind) => f.body },
  { label: "Light years from you", value: (f: EddnFind) => f.distanceLy },
  { label: "Uploaded with", value: (f: EddnFind) => f.software },
];

const SHOWN = 20;

export function EddnWatchSection({
  prefs,
  status,
  myRulesOn,
  busy,
  onSave,
}: {
  prefs: EddnWatchPrefsDTO;
  status: EddnWatchStatusDTO | undefined;
  /** How many of his notable-body rules are switched on. */
  myRulesOn: number;
  busy: boolean;
  onSave: (patch: EddnWatchPatch) => void;
}) {
  const [live, setLive] = useState<EddnWatchStatusDTO | undefined>(status);
  const [finds, setFinds] = useState<EddnFind[] | null>(null);
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState("");
  useEffect(() => setLive(status), [status]);
  // While it is on, the status line and the finds follow along (every 5 s / 30 s); off, nothing is asked.
  useEffect(() => {
    let alive = true;
    const loadFinds = () =>
      void fetch("/api/eddn/finds")
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { finds?: EddnFind[] } | null) => {
          if (alive && j?.finds) setFinds(j.finds);
        })
        .catch(() => {
          /* the list stays as it was */
        });
    loadFinds();
    if (!prefs.on) return () => void (alive = false);
    const statusTimer = setInterval(() => {
      void fetch("/api/settings/notify")
        .then((r) => (r.ok ? r.json() : null))
        .then((j: NotifySettingsDTO | null) => {
          if (alive && j?.eddn) setLive(j.eddn);
        })
        .catch(() => {
          /* the line stays as it was */
        });
    }, 5000);
    const findsTimer = setInterval(loadFinds, 30_000);
    return () => {
      alive = false;
      clearInterval(statusTimer);
      clearInterval(findsTimer);
    };
  }, [prefs.on]);

  const setRule = (i: number, patch: Partial<EddnCodexRule>) =>
    onSave({ codexRules: prefs.codexRules.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const addRule = () => {
    const text = adding.trim();
    if (!text) return;
    setAdding("");
    onSave({ codexRules: [...prefs.codexRules, { id: "", name: "", on: true, text }] });
  };
  const shown = finds ? (all ? finds : finds.slice(0, SHOWN)) : [];

  return (
    <div className="options-eddn">
      <div className="options-notify-grid">
        <label className="options-toggle">
          <input type="checkbox" checked={prefs.on} disabled={busy} onChange={(ev) => onSave({ on: ev.target.checked })} />
          <span>Watch EDDN for other commanders&apos; finds</span>
        </label>
      </div>
      <p className="dim tiny options-notify-sub" role="status">
        {eddnStatusLine(live)}
      </p>
      {tabStore.get().on ? (
        <div className="options-oneline">
          <button type="button" className="btn-small ui-btn ui-btn--secondary ui-btn--sm" onClick={() => tabStore.open("eddn")}>
            Open the EDDN watch tab
          </button>
          <span className="dim tiny">everything heard, searchable, with alerts on the main screen while the tab is open</span>
        </div>
      ) : null}

      <p className="dim tiny options-notify-sub">Ready-made rules</p>
      <div className="options-notify-grid">
        {EDDN_PRESETS.filter((x) => !x.rare).map((x) => (
          <label key={x.key} className="options-toggle">
            <input
              type="checkbox"
              checked={prefs.presets[x.key]}
              disabled={busy}
              onChange={(ev) => onSave({ presets: { [x.key]: ev.target.checked } })}
            />
            <span>{x.label}</span>
          </label>
        ))}
        <label className="options-toggle">
          <input
            type="checkbox"
            checked={prefs.bioMin != null}
            disabled={busy}
            onChange={(ev) => onSave({ bioMin: ev.target.checked ? 3 : null })}
          />
          <span>Biological signals, from</span>
          {prefs.bioMin != null ? (
            <DraftNumber
              min={1}
              max={20}
              value={prefs.bioMin}
              disabled={busy}
              ariaLabel="Biological signals from"
              onCommit={(bioMin) => onSave({ bioMin })}
            />
          ) : null}
        </label>
        <label className="options-toggle" title="The notable-body rules above, run on other commanders' scans too">
          <input type="checkbox" checked={prefs.myRules} disabled={busy} onChange={(ev) => onSave({ myRules: ev.target.checked })} />
          <span>
            My notable-body rules ({myRulesOn} on)
          </span>
        </label>
      </div>

      <p className="dim tiny options-notify-sub">Rare star classes: {RARE_STAR_SUMMARY} (Spansh)</p>
      <div className="options-notify-grid">
        {EDDN_PRESETS.filter((x) => x.rare).map((x) => (
          <label key={x.key} className="options-toggle" title={x.rare}>
            <input
              type="checkbox"
              checked={prefs.presets[x.key]}
              disabled={busy}
              onChange={(ev) => onSave({ presets: { [x.key]: ev.target.checked } })}
            />
            <span>{x.label}</span>
          </label>
        ))}
      </div>

      <p className="dim tiny options-notify-sub">
        Codex entries whose name holds a text (e.g. Green Gas Giant, Amphora, Fumerola Aquatis)
      </p>
      <div className="options-rules">
        {prefs.codexRules.map((r, i) => (
          <div key={r.id} className="options-rule options-eddn__codex">
            <label className="options-toggle" title="Off keeps the rule without using it">
              <input type="checkbox" checked={r.on} disabled={busy} onChange={(ev) => setRule(i, { on: ev.target.checked })} />
            </label>
            <DraftText className="options-rule__text" value={r.text} disabled={busy} ariaLabel="Codex name holds" onCommit={(text) => setRule(i, { text })} />
            <DraftText
              className="options-rule__name"
              value={r.name}
              optional
              disabled={busy}
              placeholder="name in the notice (optional)"
              ariaLabel="Rule name"
              onCommit={(name) => setRule(i, { name })}
            />
            <button
              type="button"
              className="btn-small ui-btn ui-btn--secondary ui-btn--sm"
              disabled={busy}
              aria-label={`Delete the codex rule ${r.text}`}
              onClick={() => onSave({ codexRules: prefs.codexRules.filter((_, k) => k !== i) })}
            >
              ×
            </button>
          </div>
        ))}
        {prefs.codexRules.length < EDDN_CODEX_RULES_MAX ? (
          <div className="options-rule options-eddn__codex">
            <input
              type="text"
              className="options-rule__text"
              value={adding}
              placeholder="Add: a codex name or part of one"
              aria-label="New codex rule"
              maxLength={60}
              disabled={busy}
              onChange={(ev) => setAdding(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter") addRule();
              }}
            />
            <button type="button" className="btn-small ui-btn ui-btn--secondary ui-btn--sm" disabled={busy || !adding.trim()} onClick={addRule}>
              Add
            </button>
          </div>
        ) : null}
      </div>

      <div className="options-focus-grid">
        <label htmlFor="eddn-range">Where</label>
        <span>
          <select
            id="eddn-range"
            className="options-inline-select"
            value={prefs.maxLy == null ? "any" : "within"}
            disabled={busy}
            onChange={(ev) => onSave({ maxLy: ev.target.value === "any" ? null : 1000 })}
          >
            <option value="any">anywhere</option>
            <option value="within">within</option>
          </select>{" "}
          {prefs.maxLy != null ? (
            <>
              <DraftNumber min={1} max={100_000} value={prefs.maxLy} disabled={busy} ariaLabel="Within light years" onCommit={(maxLy) => onSave({ maxLy })} />{" "}
              <span className="dim">ly of you</span>
            </>
          ) : null}
        </span>
        <label htmlFor="eddn-new-only">Only new</label>
        <span>
          <label className="options-toggle" title="A body counts only when its scan says nobody had discovered it; a codex entry only when a body of its system is heard undiscovered within 5 minutes">
            <input id="eddn-new-only" type="checkbox" checked={prefs.newOnly} disabled={busy} onChange={(ev) => onSave({ newOnly: ev.target.checked })} />
            <span>New discoveries only: bodies nobody had scanned before</span>
          </label>
          {prefs.newOnly ? (
            <span className="dim tiny options-eddn__note" role="note">
              {" "}
              Pair it with rare rules (green gas giants, rare star classes, a codex entry). A common one (Earth-like, terraformable, neutron stars, high
              biological counts) can still bring many notices an hour across the galaxy: the hourly cap holds the rest back, but keep the rules narrow.
            </span>
          ) : null}
        </span>
        <label htmlFor="eddn-per-hour">At most</label>
        <span>
          <DraftNumber id="eddn-per-hour" min={1} max={EDDN_PER_HOUR_MAX} value={prefs.perHour} disabled={busy} onCommit={(perHour) => onSave({ perHour })} />{" "}
          <span className="dim">notices an hour per rule (the rest are counted and told in one line)</span>
        </span>
      </div>

      <div className="options-oneline">
        <span className="dim tiny">
          Last finds{finds ? ` (${finds.length.toLocaleString("en-US")})` : ""}
        </span>
        {finds && finds.length ? (
          <button
            type="button"
            className="btn-small ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => downloadCsv(csvFileName("EDDN finds"), toCsv(finds, FIND_CSV))}
          >
            Export CSV
          </button>
        ) : null}
      </div>
      {finds && finds.length ? (
        <ul className="options-eddn__finds">
          {shown.map((f) => (
            <li key={`${f.ruleKey}|${f.subject}`}>
              <span className="dim tiny">{f.at.slice(0, 16).replace("T", " ")}</span> <strong>{f.label}</strong> — {f.why}
              {f.system ? (
                <>
                  , {f.body ?? f.system} <CopySystemButton system={f.system} />
                </>
              ) : null}
              {f.distanceLy != null ? <span className="dim"> · {Math.round(f.distanceLy).toLocaleString("en-US")} ly</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="dim tiny">{prefs.on ? "Nothing found yet." : "Switched off."}</p>
      )}
      {finds && finds.length > SHOWN ? (
        <button type="button" className="btn-small ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setAll(!all)}>
          {all ? "Show the last 20" : `Show all ${finds.length.toLocaleString("en-US")}`}
        </button>
      ) : null}
    </div>
  );
}
