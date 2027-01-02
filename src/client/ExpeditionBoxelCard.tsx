/**
 * One expedition boxel's card in the galaxy map's selection panel (split out of ExpeditionDrawer.tsx,
 * plan-1.4.5 §3): its score, what it holds, its unrecorded systems and the Spansh look-up.
 */
import { lookupSourceName } from "@shared/lookupSource";
import { useEffect, useRef, useState } from "react";
import type { ExpeditionBoxelDTO, ExpeditionCandidatesDTO } from "@shared/dto/expedition";
import { fmtLy } from "@shared/format";
import { catalogueStarsTitle } from "./boxel/catalogueStars";
import { formatValue } from "./galaxy3d/clusters";
import { CopySystemButton } from "./CopySystemButton";
import { ExpeditionKnownSystems } from "./ExpeditionKnownSystems";
import { heliumRichWords, heliumSource } from "@shared/heliumWords";
import { crShort } from "./expeditionFocus";
import { systemsWords } from "./ExpeditionSearchRows";
import { jsonOrNull } from "./http";
import { CANDIDATES_SHOWN, EXP_LIST, type Xyz } from "./ExpeditionDrawer";

/** While the boxel's Spansh look-up waits or runs, its names are asked for again this often. */
const LOOKUP_POLL_MS = 5_000;

/** The side card for a selected boxel: its score and the system names nobody has recorded. */
export function ExpeditionBoxelCard({
  b,
  species,
  targetLabel = null,
  inPlan,
  onTogglePlan,
  ship,
  target = null,
  visitShare = 0,
  openOnly = false,
}: {
  b: ExpeditionBoxelDTO;
  /** The hunt's Visit setting (0..1): the names of this share or more; 0: the whole boxel. */
  visitShare?: number;
  /** The hunt's "Not fully explored only": the systems known whole are only counted. */
  openOnly?: boolean;
  /** The field's target (`star:…`): the names come likeliest first, each with its share. */
  target?: string | null;
  species: boolean;
  /** Looking for bodies, stars or worth (plan 5.2): what the matches are, in words. */
  targetLabel?: string | null;
  inPlan: boolean;
  onTogglePlan: () => void;
  ship: Xyz | null;
}) {
  const [c, setC] = useState<ExpeditionCandidatesDTO | null>(null);
  // Asked again while its Spansh look-up is waiting or being read, so the names Spansh knows drop out.
  const [rev, setRev] = useState(0);
  const lookupState = c?.lookup?.state ?? null;
  useEffect(() => {
    if (lookupState !== "queued" && lookupState !== "running") return;
    const t = setTimeout(() => setRev((r) => r + 1), LOOKUP_POLL_MS);
    return () => clearTimeout(t);
  }, [lookupState, rev]);
  useEffect(() => setC(null), [b.key]);
  useEffect(() => {
    const q = new URLSearchParams({
      key: b.key,
      ...(ship ? { x: String(ship.x), y: String(ship.y), z: String(ship.z) } : {}),
      ...(target?.startsWith("star:") ? { target } : {}),
    });
    const ac = new AbortController();
    void fetch(`/api/expedition/boxel?${q}`, { signal: ac.signal })
      .then(jsonOrNull<ExpeditionCandidatesDTO>)
      .then((j: ExpeditionCandidatesDTO | null) => {
        if (!ac.signal.aborted) setC(j);
      })
      .catch(() => undefined);
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.key, rev, target]);
  // Opened on a boxel nobody has looked up: its look-up is asked for at once (the button stays for a retry).
  const autoAsked = useRef("");
  useEffect(() => {
    if (c?.lookup?.state !== "none" || !b.name || autoAsked.current === b.key) return;
    autoAsked.current = b.key;
    lookUp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.lookup?.state, b.key]);
  const lookUp = () => {
    if (!b.name) return;
    void fetch(`/api/expedition/lookup?name=${encodeURIComponent(b.name)}`, { method: "POST" })
      .then(() => setRev((r) => r + 1))
      .catch(() => undefined);
  };
  return (
    <div data-testid="g3d-expedition-card">
      <h2 className="g3d-panel__name">{b.name ?? `${b.code} boxel`}</h2>
      <p className="g3d-panel__meta">
        Expedition · {b.code} boxel, {b.cubeLy} ly across{b.region ? ` · ${b.region}` : ""}
      </p>
      {b.mixed ? (
        <p className="g3d-panel__note">A hand-named sector shares this sector: near it, the systems may carry that sector&apos;s name instead.</p>
      ) : null}
      <dl className="g3d-exp-facts tw:grid tw:grid-cols-[auto_minmax(0,1fr)] tw:gap-[2px_10px] tw:m-[6px_0] tw:text-xs tw:[&_dt]:text-muted tw:[&_dd]:m-0">
        {b.helium ? (
          <>
            <dt>Helium</dt>
            <dd data-testid="g3d-expedition-card-helium">
              <strong>{b.helium.pct.toFixed(1)} %</strong> {heliumSource(b.helium)}
              {b.helium.rich != null ? ` · ${heliumRichWords(b.helium)}` : ""}
            </dd>
          </>
        ) : null}
        {b.matches != null ? (
          <>
            <dt>Expected</dt>
            <dd>
              ≈{b.matches < 10 ? b.matches.toFixed(2) : Math.round(b.matches)} {targetLabel ?? "matches"} in its unflown systems
              {b.countFrom === "predictor"
                ? " (the star predictor's own count of its unlogged numbers, by their dice and the boxel's known stars)"
                : " (from the systems Spansh holds whole like it)"}
            </dd>
          </>
        ) : null}
        {b.spansh ? (
          <>
            <dt>{lookupSourceName(b.spansh.source)}</dt>
            <dd>
              {b.spansh.known.toLocaleString("en-US")} of its systems known
              {b.spansh.found != null ? `, ${b.spansh.found} of them with it already` : ""} (looked up {b.spansh.fetchedAt.slice(0, 10)}
              {b.matches != null ? "; the expected count is after both" : ""})
            </dd>
          </>
        ) : null}
        {b.detourLy != null ? (
          <>
            <dt>Route</dt>
            <dd>
              {fmtLy(b.detourLy)} detour · {fmtLy(b.offLy ?? 0)} off the line · {Math.round((b.along ?? 0) * 100)} % of the way
            </dd>
          </>
        ) : null}
        <dt>Worth</dt>
        <dd>
          {species ? `${(b.speciesBodies ?? 0).toFixed(2)} bodies of the species expected` : `${formatValue(b.ev / 100_000)} in first footfalls expected`}
        </dd>
        <dt>Per jump</dt>
        <dd>
          {crShort(b.evPerJump)} CR · {b.jumps} jumps ({fmtLy(b.distanceLy)} away, then one per system)
        </dd>
        <dt>Systems</dt>
        <dd>
          {b.proven ? `${systemsWords(b)} · about ${b.systems.toLocaleString("en-US")} expected` : `about ${b.systems}`} · {Math.round(b.pBio * 1000) / 10} % with biology here · {b.recorded} already recorded
          {b.barren ? ` · ${b.barren} flown since 2025 without biology` : ""}
          {b.visited ? ` · ${b.visited} visited by you` : ""}
        </dd>
        {b.topGenera.length ? (
          <>
            <dt>Mostly</dt>
            <dd>{b.topGenera.map((g) => `${g.genus} ${Math.round(g.share * 100)} %`).join(" · ")}</dd>
          </>
        ) : null}
      </dl>
      <p>
        <button type="button" className="btn-top-toggle" aria-pressed={inPlan} onClick={onTogglePlan}>
          {inPlan ? "Take out of the plan" : "Add to the plan"}
        </button>
      </p>
      {c?.lookup ? (
        <p className="dim" data-testid="g3d-expedition-lookup">
          {c.lookup.state === "done" ? (
            <>Checked against {lookupSourceName(c.lookup.source)} {c.lookup.fetchedAt?.slice(0, 10)}: the systems it knows are left out below.</>
          ) : c.lookup.state === "running" ? (
            <>Looking it up… (EDEXO-API while it is online, else Spansh a page every 5 s)</>
          ) : c.lookup.state === "queued" ? (
            <>Waiting for its look-up…</>
          ) : (
            <>
              Not looked up yet: systems found without biology may still be listed below.{" "}
              <button type="button" className="btn-top-toggle" onClick={lookUp}>
                Look up
              </button>
            </>
          )}
        </p>
      ) : null}
      {c?.known?.length ? <ExpeditionKnownSystems known={c.known} counts={c.knownStates} openOnly={openOnly} /> : null}
      {c ? (
        <CandidateNames
          c={c}
          named={!!b.name}
          targetLabel={targetLabel}
          huntCount={b.matches ?? null}
          huntFromPredictor={b.countFrom === "predictor"}
          visitShare={visitShare}
        />
      ) : (
        <p className="dim">Listing its systems…</p>
      )}
    </div>
  );
}

/** One part of the names: a heading, the first CANDIDATES_SHOWN names, and "All" for the rest the server sent. */
function NameList({
  title,
  names,
  count,
  testId,
  stars,
  prefixLen,
  likelyOnly = false,
  likelyFrom = LIKELY_SHARE,
}: {
  title: string;
  names: readonly string[];
  count: number;
  testId: string;
  stars?: ExpeditionCandidatesDTO["stars"];
  prefixLen: number;
  /** Only the names likely to be the hunted star (`likelyFrom` or more). */
  likelyOnly?: boolean;
  likelyFrom?: number;
}) {
  const [all, setAll] = useState(false);
  const pool = likelyOnly ? names.filter((n) => (stars?.[n.slice(prefixLen)]?.share ?? 0) >= likelyFrom) : names;
  const shown = all ? pool : pool.slice(0, CANDIDATES_SHOWN);
  if (likelyOnly && pool.length === 0)
    return (
      <>
        <p className="g3d-menu__sub">{title}</p>
        <p className="dim tiny">None of these is likely to be it.</p>
      </>
    );
  return (
    <>
      <p className="g3d-menu__sub">{title}</p>
      <ul className={`g3d-exp-names ${EXP_LIST} tw:[&_li]:text-xs tw:[&_li]:flex tw:[&_li]:items-center tw:[&_li]:gap-[6px]`} data-testid={testId}>
        {shown.map((n) => {
          const st = stars?.[n.slice(prefixLen)];
          // The hunted star stands out (owner 2026-12-04: "a wall of TTS and I can't see any wolf-rayets").
          const hit = (st?.share ?? 0) >= HIT_SHARE;
          return (
            // Inline weight: a panel rule sets the list's weight over a utility class.
            <li key={n} className={hit ? "tw:text-[var(--accent-bright)]" : undefined} style={hit ? { fontWeight: 700 } : undefined} data-hit={hit || undefined}>
              {hit ? "★ " : ""}
              {n} <CopySystemButton system={n} />
              {st ? (
                <span className={hit ? undefined : "dim"} title={st.title}>
                  {st.short}
                  {st.share != null && st.share >= 0.01 ? ` · ${Math.round(st.share * 100)} %` : ""}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {pool.length > CANDIDATES_SHOWN ? (
        <button type="button" className="btn-top-toggle" onClick={() => setAll((v) => !v)}>
          {all ? "Fewer" : !likelyOnly && names.length < count ? `The first ${names.length} of ${count.toLocaleString("en-US")}` : `All ${pool.length}`}
        </button>
      ) : null}
    </>
  );
}

/** A name this likely to be the hunted star is marked (bold, accent, ★). */
const HIT_SHARE = 0.25;
/** "Only the likely ones" keeps names this likely or more, unless the hunt's Visit setting says another share. */
const LIKELY_SHARE = 0.1;

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * The names nobody has logged, in two parts (owner 2026-12-04: no fixed 200; "ONLY undiscovered systems"): below the
 * highest known number they exist; past it they may not, so they show only when asked for.
 */
function CandidateNames({
  c,
  named,
  targetLabel,
  huntCount,
  huntFromPredictor = false,
  visitShare = 0,
}: {
  c: ExpeditionCandidatesDTO;
  named: boolean;
  /** The hunted star in words ("systems with a Wolf-Rayet star (any)"). */
  targetLabel: string | null;
  /** The hunt's own count for the boxel. */
  huntCount: number | null;
  /** That count is the star predictor's (not the tables' average of boxels like it). */
  huntFromPredictor?: boolean;
  /** The hunt's Visit setting: "Likely names only" from this share (the list starts filtered); 0: the whole boxel. */
  visitShare?: number;
}) {
  const likelyFrom = visitShare > 0 ? visitShare : LIKELY_SHARE;
  const [sureOnly, setSureOnly] = useState(true);
  const [likelyOnly, setLikelyOnly] = useState(visitShare > 0);
  // The hunt's Visit setting changed with the card open: the filter follows it (review 2026-12-04).
  useEffect(() => setLikelyOnly(visitShare > 0), [visitShare]);
  if (!named) return <p className="dim">The sector has no known name, so its systems cannot be named.</p>;
  const sureCount = c.candidatesCount ?? c.candidates.length;
  const maybe = c.maybe ?? [];
  const maybeCount = c.maybeCount ?? maybe.length;
  const top = c.highestKnown;
  const checked = c.lookup?.state === "done";
  // The names are "<prefix><number>": the stars are keyed by the number.
  const prefixLen = (c.candidates[0] ?? c.maybe?.[0] ?? "").replace(/\d+$/, "").length;
  const ranked = Object.values(c.stars ?? {}).some((st) => st.share != null);
  const likely = Object.values(c.stars ?? {}).filter((st) => (st.share ?? 0) >= likelyFrom).length;
  const p = c.predicted;
  const fmt = (n: number) => (n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString("en-US"));
  return (
    <>
      {p ? (
        <p className="tiny" data-testid="g3d-expedition-predicted">
          {p.sure + p.maybe < 0.5
            ? `The star predictor expects ≈${fmt(p.sure + p.maybe)} ${targetLabel ?? "of the hunted star"} among these names: the known stars put this boxel's systems on another path.${
                huntCount != null && huntCount >= 1 && !huntFromPredictor
                  ? ` The ≈${fmt(huntCount)} above is the average of boxels like it, not this one's stars.`
                  : ""
              }`
            : `The star predictor expects ≈${fmt(p.sure)} ${targetLabel ?? "of the hunted star"} among the names below the highest known number${
                p.maybe >= 0.05 ? `, ≈${fmt(p.maybe)} more past it` : ""
              }; ★ marks the likeliest.`}
        </p>
      ) : null}
      <p className="dim tiny">
        {top == null
          ? "No system of this boxel is known yet."
          : `Highest known system number: ${top} · ${plural(c.knownSystems, "system", "systems")} known`}
        {c.estimate ? ` · about ${c.estimate.toLocaleString("en-US")} expected in all` : ""}
        {c.nebulae ? ` · ${plural(c.nebulae, "nebula", "nebulae")} left out` : ""}
        {c.catalogueStars ? (
          <span title={catalogueStarsTitle(c.catalogueStars)}> · {plural(c.catalogueStars, "catalogue star", "catalogue stars")} left out</span>
        ) : null}
        {checked ? "" : " · not checked against Spansh yet: some below may be known"}
        {ranked ? " · likeliest for the hunt first, by their predicted star" : ""}
      </p>
      {ranked && (likely || visitShare > 0) ? (
        <label className="tw:flex tw:items-center tw:gap-[6px] tw:text-xs tw:m-[6px_0]">
          <input type="checkbox" checked={likelyOnly} onChange={(e) => setLikelyOnly(e.target.checked)} data-testid="g3d-expedition-likely-only" />
          Only the names likely to be it ({likely.toLocaleString("en-US")}, {Math.round(likelyFrom * 100)} % or more
          {visitShare > 0 ? ", as the hunt's Visit setting" : ""})
        </label>
      ) : null}
      {sureCount ? (
        <NameList
          title={
            c.knownUnnamed
              ? `${sureCount === 1 ? "This one" : `These ${sureCount.toLocaleString("en-US")}`} below the highest known number exist. ${c.knownUnnamed.toLocaleString("en-US")} of them ${c.knownUnnamed === 1 ? "is" : "are"} known already; a look-up tells which:`
              : `Nobody has logged ${sureCount === 1 ? "this one" : `these ${sureCount.toLocaleString("en-US")}`}; below the highest known number, so they exist:`
          }
          names={c.candidates}
          count={sureCount}
          testId="g3d-expedition-names"
          stars={c.stars}
          prefixLen={prefixLen}
          likelyOnly={likelyOnly}
          likelyFrom={likelyFrom}
        />
      ) : (
        <p className="dim">{top == null ? "" : "Every number up to the highest known one is logged."}</p>
      )}
      {maybeCount ? (
        <label className="tw:flex tw:items-center tw:gap-[6px] tw:text-xs tw:m-[6px_0]">
          <input type="checkbox" checked={sureOnly} onChange={(e) => setSureOnly(e.target.checked)} data-testid="g3d-expedition-sure-only" />
          Only systems that certainly exist ({plural(maybeCount, "more", "more")} past {top == null ? "the start" : `number ${top}`} may not)
        </label>
      ) : null}
      {maybeCount && !sureOnly ? (
        <NameList
          title={`Past the highest known number, up to the expected size: ${plural(maybeCount, "name", "names")} that may not exist:`}
          names={maybe}
          count={maybeCount}
          testId="g3d-expedition-maybe"
          stars={c.stars}
          prefixLen={prefixLen}
          likelyOnly={likelyOnly}
          likelyFrom={likelyFrom}
        />
      ) : null}
    </>
  );
}
