import type { ReactNode } from "react";
import type { HudBody, HudSnapshot } from "../types";
import { HUD_LIST_ROWS, cap, listRowLimit, norm } from "../core";
import { rowCap } from "../fitRows";
import { pref } from "../theme";
import { Head, type HudSection } from "../parts";
import { chanceTone } from "../../../shared/chanceTone";
import { footfallPrice } from "../../../shared/footfallValue";
import { PHOTO_WANTED_TITLE } from "../../../shared/photoPlants";

/* ============================================================== Exo candidates ============== */
type Match = HudBody["matches"][number];
type Entry = Partial<Match["entry"]>;

export function speciesOnly(entry: Entry): string {
  const g = (entry.genus || "").trim();
  const d = (entry.displayName || "").trim();
  if (!g) return d || "—";
  const prefix = g + " ";
  if (d.length >= prefix.length && d.substring(0, prefix.length).toLowerCase() === prefix.toLowerCase()) {
    const rest = d.substring(prefix.length).trim();
    return rest || d;
  }
  return d || "—";
}
export function bodyByKey(d: HudSnapshot, key: string | null): HudBody | null {
  if (!key) return null;
  for (const b of d.bodies || []) if ((b.state?.key || "") === key) return b;
  if (d.exoOverlayFocusBody && (d.exoOverlayFocusBody.state?.key || "") === key) return d.exoOverlayFocusBody;
  return null;
}
/*
  Which body the list is about.

  His last choice wins (owner, 2026-12-23: "targeting a body is a manual override that changes to that body, but F1
  and F2 still changes it"): the body targeted in the game (`Status.json` `Destination`), so finishing a plant on C 2
  with C 3 targeted he has C 3's list already, until a tab or a body key picks another (`targetLeads`). Otherwise the
  app's focus: the tab selected in the UI, else the last touchdown.
*/
function leadingTarget(d: HudSnapshot): { key: string; name: string } | null {
  const dest = d.statusDestination;
  if (!dest || !(dest.bodyId > 0) || !dest.name || d.targetLeads === false) return null;
  return { key: String(dest.systemAddress) + ":" + String(dest.bodyId), name: dest.name };
}
/** The key of the body the list is about, for the body line's pill. */
export function listBodyKey(d: HudSnapshot): string | null {
  return leadingTarget(d)?.key ?? d.exoOverlayFocusBodyKey ?? null;
}
export function resolveListBody(d: HudSnapshot): { body: HudBody | null; key: string; name: string; target: boolean } | null {
  const target = leadingTarget(d);
  const focusKey = d.exoOverlayFocusBodyKey || null;
  if (target && target.key !== focusKey) return { body: bodyByKey(d, target.key), ...target, target: true };
  if (!focusKey) return null;
  const fb = bodyByKey(d, focusKey);
  return {
    body: fb,
    key: focusKey,
    name: fb ? fb.tabLabel || fb.state?.bodyName || focusKey : focusKey,
    target: false,
  };
}
type Progress = { text: string; cls: string; confirmed: boolean };
/**
 * Same rule as the app's candidate list: the unlikely tier stays hidden — unless something has
 * actually confirmed the species on this body (a completed analysis, a genus lock from an on-foot
 * scan, or the run in progress), in which case it is shown whatever the matcher thinks.
 */
export function speciesProgress(
  m: Match,
  st: Partial<HudBody["state"]>,
  eo: HudSnapshot["exoOrganicOverlay"] | undefined,
  bodyKey: string,
): Progress | null {
  const name = norm(m.entry?.displayName);
  if (m.organicAnalysisComplete) return { text: m.organicSold ? "sold" : "3/3", cls: "done", confirmed: true };
  if (eo && eo.visible === true && eo.trackingBodyKey === bodyKey && norm(eo.speciesDisplay) === name) {
    const n = Math.max(0, Math.min(3, eo.sampleCount || 0));
    return { text: n + "/3", cls: "live", confirmed: true };
  }
  for (const lock of st?.organicGenusLocks || []) {
    // Not a sibling moon's species copied here as a hint (2026-10-03), nor what others logged (Spansh).
    if (!lock.fromSibling && lock.source !== "spansh" && norm(lock.speciesLocalised) === name) return { text: "seen", cls: "seen", confirmed: true };
  }
  return null;
}
/** Rarity tier → [mark, colour, name]; the colours are the app's (shared/speciesRarity.ts). */
const RARITY: Record<string, [string, string, string]> = {
  legendary: ["L", "#f5b83d", "Legendary"],
  epic: ["E", "#b77cf2", "Epic"],
  rare: ["R", "#4f9cf5", "Rare"],
  uncommon: ["U", "#4cc46a", "Uncommon"],
  common: ["C", "#9aa0a8", "Common"],
};

export type CandidateOpts = { activeTop: boolean; scanned: "place" | "top" | "hidden"; max: number };
/** The most rows the setting allows; 9 by default (the HUD's other lists). */
export const CAND_MAX_ROWS = 30;

export function candidateOpts(): CandidateOpts {
  const s = pref("edexoHudCandScanned", "place");
  const max = Math.round(Number(pref("edexoHudCandMax", String(HUD_LIST_ROWS))));
  return {
    activeTop: pref("edexoHudCandActiveTop", "1") !== "0",
    scanned: s === "top" || s === "hidden" ? s : "place",
    max: Number.isFinite(max) ? Math.max(1, Math.min(CAND_MAX_ROWS, max)) : HUD_LIST_ROWS,
  };
}

/** The rows in the order shown: the species being sampled, then the scanned ones when asked, then the rest; pure. */
export function arrangeCandidates<T extends { prog: Progress | null }>(rows: T[], o: CandidateOpts): T[] {
  const live = (r: T) => r.prog?.cls === "live";
  const done = (r: T) => r.prog?.cls === "done";
  const kept = o.scanned === "hidden" ? rows.filter((r) => !done(r)) : rows;
  const rank = (r: T) => (o.activeTop && live(r) ? 0 : o.scanned === "top" && done(r) ? 1 : 2);
  // Array.prototype.sort is stable: within each group the chosen order stays.
  return [...kept].sort((a, b) => rank(a) - rank(b));
}

function Facts({
  body,
  sig,
  dss,
  target,
}: {
  body: string | null;
  sig: string | null;
  dss: boolean | null;
  target: boolean;
}) {
  return (
    <div className="facts">
      <span className="fact fact--body">
        <span className="k" data-f="bodyK">
          {target ? "Target body" : "Body"}
        </span>
        <span className={"v" + (body ? "" : " dim") + (target ? " tgt" : "")} data-f="body" title={body || ""}>
          {body || "—"}
        </span>
      </span>
      <span className="fact">
        <span className="k">Bio signals</span>
        <span className={"v" + (sig ? "" : " dim")} data-f="sig">
          {sig || "—"}
        </span>
      </span>
      <span className="fact">
        <span className="k">DSS</span>
        <span className={"v" + (dss == null ? " dim" : dss ? " yes" : "")} data-f="dss">
          {dss == null ? "—" : dss ? "Yes" : "No"}
        </span>
      </span>
    </div>
  );
}

function Region({ d }: { d: HudSnapshot }) {
  const showRegion = pref("edexoHudRegion", "1") !== "0";
  // Where the ship is (shipRegion), not the system the app is showing.
  const here = d.shipRegion;
  const regionName = here && here.name ? here.name : null;
  return (
    <div className="region" data-f="region" style={{ display: showRegion && regionName ? "" : "none" }}>
      <span className="k">Region</span>
      <span className="v" data-f="regionV">
        {regionName || "—"}
      </span>
    </div>
  );
}

function Shell({
  d,
  status,
  facts,
  children,
}: {
  d: HudSnapshot;
  status: string;
  facts: Parameters<typeof Facts>[0];
  children?: ReactNode;
}) {
  return (
    <>
      <Head title="Exo candidates" status={status} />
      <Facts {...facts} />
      <Region d={d} />
      <ul className="hud-list" data-f="list">
        {children}
      </ul>
    </>
  );
}

const plain = (text: string) => <li className="plain">{text}</li>;
const NONE = { body: null, sig: null, dss: null, target: false };

function Candidates({ d }: { d: HudSnapshot }) {
  if (d.journalBoot) return <Shell d={d} status="Journal loading" facts={NONE} />;
  const pick = resolveListBody(d);
  if (!pick)
    return (
      <Shell d={d} status="No focus" facts={NONE}>
        {plain("Select a body in the app, target one, or land to sync focus.")}
      </Shell>
    );
  const bc = pick.body;
  if (!bc)
    return (
      <Shell d={d} status={pick.target ? "Target" : "No data"} facts={{ ...NONE, body: pick.name, target: pick.target }}>
        {plain(pick.target ? "No exobiology data for this body yet — FSS or DSS it." : "No exobiology data for this body.")}
      </Shell>
    );
  const st = bc.state || ({} as HudBody["state"]);
  const label = (bc.tabLabel || st.bodyName || st.key || "").trim() || pick.name || "—";
  const sig = st.biologicalSignals;
  const bioZero = sig === 0;
  const eo = d.exoOrganicOverlay;
  const rows: { m: Match; prog: Progress | null; cr: number }[] = [];
  for (const m of bc.matches || []) {
    const prog = speciesProgress(m, st, eo, pick.key);
    // As the app's list (BodyPane likelyMatches): an unlikely species he sampled here stays, with its banner.
    if (m.unlikely && m.sampledHere !== true && !(prog && prog.confirmed)) continue;
    rows.push({ m, prog, cr: 0 });
  }
  // As delivered, which is the app's order by chance (server/wsChannels.ts slimBodyForHud), or by
  // credits when the owner has asked for the value lens.
  const byValue = pref("edexoHudCandOrder", "likelihood") === "value";
  // Priced as the app prices it: ×5 once nobody has landed here, ×1 once somebody has, the list
  // price tagged "×1 ?" while nothing has said (server/wsChannels.ts slimBodyForHud).
  const foot = bc.footfall || "unknown";
  const { mult, tag: multTag } = footfallPrice(foot, !bc.listPrices);
  rows.forEach((r) => {
    r.cr = r.m.priceCredits != null && isFinite(r.m.priceCredits) ? Number(r.m.priceCredits) * mult : -1;
  });
  if (byValue) rows.sort((a, b) => b.cr - a.cr);
  const xCount = bioZero ? 0 : rows.length;
  /*
    Candidate settings (owner, 2026-11-05): the species being sampled first (on unless switched off), the scanned ones
    (3/3) first or left out, and how many rows at most.
  */
  const opts = candidateOpts();
  const shown = arrangeCandidates(rows, opts);
  const status =
    (pick.target ? "Target · " : "") +
    (bioZero ? "No biology" : xCount + " candidate" + (xCount === 1 ? "" : "s")) +
    (byValue && !bioZero ? " · by value" : "");
  const facts = {
    body: label,
    sig: xCount + " / " + (sig == null ? "—" : String(sig)),
    dss: st.dssComplete === true,
    target: pick.target,
  };
  if (bioZero) return <Shell d={d} status={status} facts={facts} />;
  // "Unknown plant" rows (shared/unknownPlants.ts, owner 2026-10-03): a signal nothing listed fills.
  const unknown = bc.unknownPlants || [];
  // What his filter leaves out (shared/exoFilter.ts).
  const out = bc.filtered;
  const most = out?.leader ? "most likely " + out.leader : "";
  if (out?.noMatch && !rows.length)
    return (
      <Shell d={d} status={(pick.target ? "Target · " : "") + "No match"} facts={facts}>
        {plain("Nothing here matches your filter")}
        {most || out.reason
          ? plain([sig ? sig + " signal" + (sig === 1 ? "" : "s") : "", most, out.reason || ""].filter(Boolean).join(", "))
          : null}
      </Shell>
    );
  if (!rows.length && !unknown.length)
    return (
      <Shell d={d} status={status} facts={facts}>
        {plain("No candidate species")}
      </Shell>
    );
  const limit = listRowLimit(opts.max);
  // Unknown plants come under the setting's rows, but not past the screen's edge (rowCap).
  const unknownShown = unknown.slice(0, Math.max(0, rowCap() - Math.min(shown.length, limit)));
  const hidden = Math.max(0, shown.length - limit) + unknown.length - unknownShown.length;
  const scannedOut = rows.length - shown.length;
  return (
    <Shell d={d} status={status} facts={facts}>
      {shown.slice(0, limit).map((r, i) => {
        const m = r.m;
        const e = (m.entry || {}) as Entry;
        const genus = cap((e.genus || "").trim() || "—");
        const sp = cap(speciesOnly(e));
        /*
          Rarity and new-codex (guild tester report, 2026-09-30: "overlays showing the codex rarity").
          The region's tier when the species grows there, else the galaxy-wide one; the app's colours.
        */
        const tier = (m.regionRarity && m.regionRarity.found && m.regionRarity.tier) || (e.rarity && e.rarity.tier);
        const rar = tier ? RARITY[tier] : undefined;
        const chance = m.presenceProbabilityPercent;
        const tone = chanceTone(chance);
        return (
          <li key={`${e.id ?? ""}-${i}`} className={r.prog ? "has-" + r.prog.cls : undefined} title={(genus + " " + sp).trim()}>
            <span className="name">
              <em>{genus + " "}</em>
              {sp}
              {rar ? (
                <span
                  className="rar"
                  style={{ color: rar[1] }}
                  title={rar[2] + (m.regionRarity && m.regionRarity.found ? " in " + m.regionRarity.region : " galaxy-wide")}
                >
                  {rar[0]}
                </span>
              ) : null}
              {m.codexNew ? (
                // FCX, as on the app's body tabs (owner, 2026-10-01; was "CX1").
                <span
                  className={m.codexFirst ? "cxnew cxnew--first" : "cxnew"}
                  title={
                    m.codexFirst
                      ? "A FIRST codex entry: nobody has logged it in this region yet (EDSM, EDAstro), you would be the first"
                      : "A new entry in your codex here"
                  }
                >
                  {m.codexFirst ? "FCX" : "CX"}
                </span>
              ) : null}
              {m.photoWanted ? (
                <span className="cxnew photo" title={PHOTO_WANTED_TITLE[m.photoWanted]}>
                  PHOTO
                </span>
              ) : null}
              {r.prog ? <span className={"prog prog--" + r.prog.cls}>{r.prog.text}</span> : null}
            </span>
            {tone ? (
              <span className={"ch ch--" + tone} title="Chance here: how likely this species is on this body">
                {Math.round(chance!)}%
              </span>
            ) : null}
            <span
              className="cr"
              title={r.cr >= 0 && foot === "unknown" ? (r.cr * 5).toLocaleString("en-US") + " CR if you take first footfall here" : undefined}
            >
              {r.cr >= 0 ? r.cr.toLocaleString("en-US") + " CR " + multTag : "— CR"}
            </span>
          </li>
        );
      })}
      {unknownShown.map((u, i) => (
        <li key={"u" + i} className="unknown-plant" title="A signal no listed species fills. Worth a look: it may be a new find.">
          <span className="name">
            <em>? </em>
            {u.genus ? "Unknown " + cap(u.genus) : "Unknown plant"}
          </span>
          <span className="cr">— CR</span>
        </li>
      ))}
      {hidden ? <li className="more">+{hidden} more — all of them in the app</li> : null}
      {out?.count ? (
        <li className="more">
          {out.count} outside your filter{most ? ", " + most : ""}
        </li>
      ) : null}
      {scannedOut ? <li className="more">{scannedOut} scanned, not listed</li> : null}
    </Shell>
  );
}

export const candidates: HudSection = {
  // What it reads of the snapshot: drawn again only when one of these changed (Panel.tsx; tests/hudSectionKeys.test.tsx).
  keys: ["bodies", "exoOrganicOverlay", "exoOverlayFocusBody", "exoOverlayFocusBodyKey", "journalBoot", "shipRegion", "statusDestination", "targetLeads"],
  // Only what speciesProgress reads: a radar frame moving the metres does not redraw the list, a new sample does.
  same: { exoOrganicOverlay: (eo) => (eo ? [eo.visible, eo.trackingBodyKey, eo.speciesDisplay, eo.sampleCount] : null) },
  initial: () => <Shell d={{}} status="Waiting for journal" facts={NONE} />,
  /* "Only when relevant": a body with biological signals is in focus. */
  relevant: (d) => {
    const pick = resolveListBody(d);
    const sig = pick && pick.body && pick.body.state ? pick.body.state.biologicalSignals : null;
    return typeof sig === "number" && sig > 0;
  },
  title: "Exo candidates",
  render: (d) => <Candidates d={d} />,
};
