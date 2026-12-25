/**
 * The System card row under the app bar (Discord batch O-E2, owner 2026-09-26).
 *
 * It replaces the name pill in the app bar and the "Stars / Notable" strip under it: neon chips in
 * one row that faded out on the right with the scrollbar hidden, so anything past the fade could not
 * be reached with a mouse. Now the system is a card of its own — name, what kind of place it is, where
 * the data came from, four figures — followed by one card per star and a card of notable bodies, all
 * of which wrap instead of fading.
 *
 * Kept short on his first look (owner, 2026-09-26): the map is the "Map" button beside the name, not
 * a small copy under the row; the four figures (bodies, bio bodies, signals, best), the "System"
 * label and the "Journal" source chip went — the body strip and the sell range already say the
 * figures, and the journal is the default source. Each star is one line with a coloured dot for what it
 * is good for.
 */
import { lookupSourceName } from "@shared/lookupSource";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import type { NotableBodyInfo, PrimaryStarHeaderEntryDTO, SystemKind } from "@shared/types";
import { CopySystemButton } from "./CopySystemButton";
import { BOOKMARK_STAR_FIELDS, BookmarkStar } from "./BookmarkButton";
import { memoOnSnapSlice, type SnapSlice } from "./snapSlice";
import { primaryStarRoleTooltip } from "./speciesMatchHelpers";
import { Tooltip } from "./ui/Tooltip";
import { RecordMedal, recordMarksByBodyId, recordMarksTitle } from "./noticesClient";
import { NspCard } from "./NspCard";
import { Disclosure } from "./ui/glyphs";
import { SystemMetalChip, SystemMetalNoDataChip, useSystemMetal } from "./SystemMetalChip";
import { SystemCardChooser, SystemFactChip, useSystemFacts } from "./SystemCardChooser";
import { useToast } from "./ui/feedback";
import { systemCardRows, type SystemCardChip, type SystemCardChipsPrefs } from "@shared/systemCardChips";
import { Fragment, useState, type ReactNode } from "react";

const KIND_LABEL: Record<SystemKind, string> = {
  bubble: "Bubble",
  colony: "Colony",
  colonising: "Colonising",
  facility: "Facility",
  empty: "Empty",
};
const KIND_TIP: Record<SystemKind, string> = {
  bubble: "Populated by Frontier: its planets were walked long ago — no first-footfall bonus here.",
  colony: "A player colony: no first-footfall bonus in populated systems.",
  colonising: "Being colonised: builders have been on the ground — no first-footfall bonus expected.",
  facility: "No residents, but something runs here — no first-footfall bonus expected.",
  empty: "Nobody lives here: a first footfall can still pay ×5.",
};

/**
 * The dot after a star's class (his colours): green scoopable, cyan neutron, red white dwarf or black
 * hole, purple anything else that cannot be scooped.
 */
function starDot(st: PrimaryStarHeaderEntryDTO): { kind: string; words: string } {
  if (st.blackHole) return { kind: "hazard", words: "Black hole" };
  if (st.starRole === "fuel") return { kind: "fuel", words: "Scoopable" };
  if (st.starRole === "neutron_boost") return { kind: "neutron", words: "Neutron star · jet boost" };
  if (st.starRole === "wd_boost") return { kind: "hazard", words: "White dwarf · boost" };
  return { kind: "none", words: "Not scoopable" };
}

const SYSTEM_CARD_FIELDS = [
  "primaryStarsHeader",
  "viewingSystemName",
  "currentSystem",
  "currentSystemKind",
  "currentRegion",
  "currentSystemAddress",
  "viewingSystemAddress",
  "remoteView",
  "notableBodies",
  "nspOutlook",
  "dScanBodies",
  "focusedSystemUndiscovered",
  "notices",
  "systemCardChips",
  ...BOOKMARK_STAR_FIELDS,
] as const;

/** Re-rendered when the system it describes changes, not on every push (snapSlice.ts). */
export const SystemCardRow = memoOnSnapSlice(SYSTEM_CARD_FIELDS, function SystemCardRow({
  snap,
  onOpenSystemMap,
  onNotableClick,
  onNotableHover,
}: {
  snap: SnapSlice<(typeof SYSTEM_CARD_FIELDS)[number]>;
  onOpenSystemMap: () => void;
  onNotableClick: (n: NotableBodyInfo, ev: ReactMouseEvent) => void;
  /** Hovered (or focused) at this point, or left (null): the quick facts while it lasts (plan 1.3.4 S-8). */
  onNotableHover?: (n: NotableBodyInfo | null, at?: { x: number; y: number }) => void;
}) {
  const header = snap.primaryStarsHeader;
  const name = header?.systemName ?? snap.viewingSystemName ?? snap.currentSystem ?? null;
  // The boxel's metallicity (owner 2026-12-05): asked again when the system or its scanned stars change.
  const address = snap.viewingSystemAddress ?? (name === snap.currentSystem ? snap.currentSystemAddress : null) ?? null;
  // Asked again when a star is added, the honk counts the bodies or the FSS finds more (a gas giant reads a, f, g, h).
  const refresh = `${header?.stars?.length ?? 0}|${snap.dScanBodies?.found ?? 0}|${snap.dScanBodies?.total ?? 0}`;
  /*
    A change in the gear shows at once and stays until a snapshot carries the same choice (review 2026-12-10: two quick
    changes, then a snapshot with only the first, and the next click started from it and lost the second). A choice no
    snapshot confirms within a few seconds (another window changed it meanwhile) gives way to the snapshot's.
  */
  const [picked, setPicked] = useState<{ over: unknown; p: SystemCardChipsPrefs; at: number } | null>(null);
  const toast = useToast();
  const confirmed = picked != null && JSON.stringify(picked.p) === JSON.stringify(snap.systemCardChips ?? null);
  const chipPrefs =
    picked && !confirmed && (picked.over === snap.systemCardChips || Date.now() - picked.at < 4000) ? picked.p : snap.systemCardChips;
  const rows = systemCardRows(chipPrefs);
  const shown = new Set<SystemCardChip>([...rows[0], ...rows[1]]);
  const metal = useSystemMetal(shown.has("metal") ? name : null, address, refresh);
  // Age, bodies, birth mass (plan-1.4.6 §91): asked only while one of them is on.
  const facts = useSystemFacts(name, address, shown.has("age") || shown.has("bodies") || shown.has("birthMass") || shown.has("nebula") || shown.has("biology") || shown.has("worlds"), refresh);
  if (!name) return null;

  const rv = snap.remoteView?.state === "ready" ? snap.remoteView : null;
  const stars = header?.stars ?? [];
  const notable = snap.notableBodies ?? [];
  // Records broken here (owner, 2026-09-30): a gold border on a star, a medal on a notable planet.
  const records = recordMarksByBodyId(snap);

  /* One chip by its name (shared/systemCardChips.ts), or nothing when it has nothing to say for this system. */
  const chipNode = (c: SystemCardChip): ReactNode => {
    switch (c) {
      case "kind":
        return snap.currentSystemKind ? (
          <Tooltip key={c} text={KIND_TIP[snap.currentSystemKind]}>
            <span className={`sys-chip sys-chip--kind-${snap.currentSystemKind}`}>{KIND_LABEL[snap.currentSystemKind]}</span>
          </Tooltip>
        ) : null;
      case "region":
        return snap.currentRegion ? (
          <Tooltip
            key={c}
            text={`${snap.currentRegion.name} — the galactic region. Several species never appear outside particular regions.`}
          >
            <span className="sys-chip">{snap.currentRegion.name}</span>
          </Tooltip>
        ) : null;
      case "metal":
        return metal?.metal ? (
          <SystemMetalChip key={c} m={metal.metal} />
        ) : metal?.noData ? (
          <SystemMetalNoDataChip key={c} d={metal.noData} />
        ) : null;
      case "honk":
        // A honk is something you did; a looked-up system has none to report.
        return snap.dScanBodies && !rv ? (
          <span
            key={c}
            className={`sys-chip ${snap.dScanBodies.honked ? "sys-chip--ok" : "sys-chip--warn"}`}
            title="Discovery scan (honk) in this system"
          >
            Honk: {snap.dScanBodies.honked ? "yes" : "no"}
          </span>
        ) : null;
      case "first":
        return snap.focusedSystemUndiscovered ? (
          <span key={c} className="sys-chip sys-chip--first" title="You were the first to discover this system">
            {/* ◆ is first discovery (the system), ⬢ first footfall (a body) — plan V4, 2026-10-04. */}
            ◆ First discovery
          </span>
        ) : null;
      case "age":
        return facts?.age ? <SystemFactChip key={c} label="Age" cell={facts.age} /> : null;
      case "bodies":
        return facts?.bodies ? <SystemFactChip key={c} label="Bodies" cell={facts.bodies} /> : null;
      case "nebula":
        return facts?.nebula ? <SystemFactChip key={c} label="Planetary nebula" cell={facts.nebula} /> : null;
      case "birthMass":
        return facts?.birthMass ? <SystemFactChip key={c} label="Birth mass" cell={facts.birthMass} /> : null;
      case "biology":
        return facts?.biology || facts?.tectonicas ? (
          <Fragment key={c}>
            {facts.biology ? <SystemFactChip label="Biology" cell={facts.biology} /> : null}
            {facts.tectonicas ? <SystemFactChip label="Tectonicas" cell={facts.tectonicas} /> : null}
          </Fragment>
        ) : null;
      case "worlds":
        return facts?.worlds ? <SystemFactChip key={c} label="ELW/WW/AW" cell={facts.worlds} /> : null;
    }
  };

  return (
    <div className="sys-row" aria-label="System">
      <div className="sys-row__cards">
        <section className="sys-card cockpit-card">
          <div className="sys-card__head">
            <span className="sys-card__name">
              {name}
              <CopySystemButton system={name} />
              <BookmarkStar snap={snap} system={name} />
            </span>
            <button
              type="button"
              className="sys-card__btn"
              onClick={onOpenSystemMap}
              title="Open the system map"
            >
              Map <Disclosure open={false} />
            </button>
            <SystemCardChooser
              prefs={chipPrefs}
              onChange={(p) => setPicked({ over: snap.systemCardChips, p, at: Date.now() })}
              onFailed={(err) => {
                setPicked(null);
                toast.error(err);
              }}
            />
          </div>
          {[0, 1].map((row) => {
            const chips = rows[row]!.map(chipNode).filter((n) => n != null);
            // Only a looked-up system says where it came from (automatic, not in the gear); the journal goes unsaid.
            const src =
              row === 0 && rv ? (
                <span
                  key="src"
                  className="sys-chip sys-chip--src"
                  title={
                    rv.source === "edexo-api"
                      ? "Not from your journals: bodies, signals and genera from EDEXO-API, kept 30 days."
                      : "Not from your journals: bodies, signals and logged species from Spansh, kept 30 days."
                  }
                >
                  {lookupSourceName(rv.source)} · {rv.fetchedAt?.slice(5, 10) ?? ""}
                </span>
              ) : null;
            // Spansh's orbits, gases and materials are on their way: the species chances may still move (P2).
            const filling =
              row === 0 && rv?.filling ? (
                <span
                  key="filling"
                  className="sys-chip sys-chip--warn"
                  title="Filling in: the orbits, gases and materials EDEXO-API does not keep yet are being fetched from Spansh. The species chances may still change until they arrive."
                >
                  Filling in…
                </span>
              ) : row === 0 && rv?.fillFailed ? (
                <span
                  key="filling"
                  className="sys-chip sys-chip--warn"
                  title="Not filled in: Spansh could not be asked for the orbits, gases and materials EDEXO-API does not keep yet. The species chances may be missing some; it is asked again in a few minutes."
                >
                  Not filled in
                </span>
              ) : null;
            if (!chips.length && !src) return null;
            return (
              <div key={row} className={`sys-card__chips${row === 1 ? " sys-card__chips--row2" : ""}`}>
                {chips}
                {src}
                {filling}
              </div>
            );
          })}
        </section>

        {/*
          Stars, then the notable bodies, two cards to a column so each group is as tall as the System card; a lone
          star is one card the full height, its class larger (owner, 2026-10-27).
        */}
        {stars.length ? (
          <div className={`sys-stars${stars.length === 1 ? " sys-stars--solo" : ""}`}>
            {stars.map((st, i) => {
              const rec = st.bodyId != null ? (records.get(st.bodyId) ?? []) : [];
              return (
              <section
                key={`${st.letter ?? "p"}-${i}`}
                className={`sys-star-card cockpit-card${rec.length ? " sys-star-card--record" : ""}`}
                title={
                  `${i === 0 ? "Main star · " : ""}${st.giantWords ? `${st.giantWords} · ` : ""}${starDot(st).words} — ${primaryStarRoleTooltip(st.starRole)}` +
                  (rec.length ? `\n${recordMarksTitle(rec)}` : "")
                }
              >
                <span className="sys-card__k">{st.letter ?? "★"}</span>
                <span className="sys-star-card__cls">{st.fullSpectralNotation || st.shortLabel || "—"}</span>
                <span
                  className={`sys-star-dot sys-star-dot--${starDot(st).kind}`}
                  aria-label={starDot(st).words}
                />
              </section>
              );
            })}
          </div>
        ) : null}

        <NspCard o={snap.nspOutlook} />

        {notable.length > 0 ? (
          <section
            className={`sys-notable-card${notable.length === 1 ? " sys-notable-card--solo" : ""}`}
            aria-label="Notable bodies"
            // Two to a column up to 6; more get a third row (and more), three columns at most, so a long list
            // does not run off the header (owner 2026-12-08: 8 notables ran past the right edge).
            style={{ "--notable-rows": notable.length <= 6 ? 2 : Math.ceil(notable.length / 3) } as CSSProperties}
          >
            <span className="sys-card__k sys-notable-card__k">Notable</span>
            <ul>
              {notable.map((n, i) => (
                <li key={`${n.bodyId}-${i}`} className="sys-notable-card__item cockpit-card">
                  <button
                    type="button"
                    className={`sys-notable-card__row${n.green ? ` sys-notable-card__row--ggg sys-notable-card__row--ggg-${n.green.level}` : ""}`}
                    aria-label={`${n.bodyLabelShort}, ${n.tag}: quick facts (a click keeps them)`}
                    onClick={(ev) => onNotableClick(n, ev)}
                    onMouseEnter={(ev) => onNotableHover?.(n, { x: ev.clientX, y: ev.clientY })}
                    onMouseLeave={() => onNotableHover?.(null)}
                    onFocus={(ev) => {
                      const r = ev.currentTarget.getBoundingClientRect();
                      onNotableHover?.(n, { x: r.right, y: r.top });
                    }}
                    onBlur={() => onNotableHover?.(null)}
                  >
                    <span className={n.dssMapped ? "sys-notable-card__dot--dss" : "sys-notable-card__dot"}>
                      ●
                    </span>{" "}
                    {n.bodyLabelShort} <span className="dim">— {n.tag}</span>
                    {n.features?.length && !n.tag.includes(n.features[0]!.label) ? (
                      <span className="sys-notable-card__features"> · {n.features.map((f) => f.label).join(" · ")}</span>
                    ) : null}
                    {n.sold ? <span className="sys-notable-card__sold">sold</span> : null}
                    {records.has(n.bodyId) ? <RecordMedal marks={records.get(n.bodyId)!} /> : null}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
});
