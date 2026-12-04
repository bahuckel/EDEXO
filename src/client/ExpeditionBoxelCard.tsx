/**
 * One expedition boxel's card in the galaxy map's selection panel (split out of ExpeditionDrawer.tsx,
 * docs/plan-1.4.5.md §3): its score, what it holds, its unrecorded systems and the Spansh look-up.
 */
import { useEffect, useState } from "react";
import type { ExpeditionBoxelDTO, ExpeditionCandidatesDTO } from "@shared/dto/expedition";
import { fmtLy } from "@shared/format";
import { formatValue } from "./galaxy3d/clusters";
import { CopySystemButton } from "./CopySystemButton";
import { crShort } from "./expeditionFocus";
import { jsonOrNull } from "./http";
import { CANDIDATES_SHOWN, CANDIDATE_CAP, EXP_LIST, type Xyz } from "./ExpeditionDrawer";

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
}: {
  b: ExpeditionBoxelDTO;
  species: boolean;
  /** Looking for bodies, stars or worth (plan 5.2): what the matches are, in words. */
  targetLabel?: string | null;
  inPlan: boolean;
  onTogglePlan: () => void;
  ship: Xyz | null;
}) {
  const [c, setC] = useState<ExpeditionCandidatesDTO | null>(null);
  const [all, setAll] = useState(false);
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
    const q = new URLSearchParams({ key: b.key, ...(ship ? { x: String(ship.x), y: String(ship.y), z: String(ship.z) } : {}) });
    const ac = new AbortController();
    void fetch(`/api/expedition/boxel?${q}`, { signal: ac.signal })
      .then(jsonOrNull<ExpeditionCandidatesDTO>)
      .then((j: ExpeditionCandidatesDTO | null) => {
        if (!ac.signal.aborted) setC(j);
      })
      .catch(() => undefined);
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.key, rev]);
  const lookUp = () => {
    if (!b.name) return;
    void fetch(`/api/expedition/lookup?name=${encodeURIComponent(b.name)}`, { method: "POST" })
      .then(() => setRev((r) => r + 1))
      .catch(() => undefined);
  };
  const names = c ? (all ? c.candidates : c.candidates.slice(0, CANDIDATES_SHOWN)) : [];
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
        {b.matches != null ? (
          <>
            <dt>Expected</dt>
            <dd>
              ≈{b.matches < 10 ? b.matches.toFixed(2) : Math.round(b.matches)} {targetLabel ?? "matches"} in its unflown systems (from the
              systems Spansh holds whole like it)
            </dd>
          </>
        ) : null}
        {b.spansh ? (
          <>
            <dt>Spansh</dt>
            <dd>
              {b.spansh.known.toLocaleString("en-US")} of its systems known
              {b.spansh.found != null ? `, ${b.spansh.found} of them with it already` : ""} (looked up{" "}
              {b.spansh.fetchedAt.slice(0, 10)}; the expected count is after both)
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
          about {b.systems} · {Math.round(b.pBio * 1000) / 10} % with biology here · {b.recorded} already recorded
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
            <>Checked against Spansh {c.lookup.fetchedAt?.slice(0, 10)}: the systems it knows are left out below.</>
          ) : c.lookup.state === "running" ? (
            <>Looking it up on Spansh… (a page every 5 s)</>
          ) : c.lookup.state === "queued" ? (
            <>Waiting for its Spansh look-up…</>
          ) : (
            <>
              Not checked against Spansh yet: systems found without biology may still be listed below.{" "}
              <button type="button" className="btn-top-toggle" onClick={lookUp}>
                Look up on Spansh
              </button>
            </>
          )}
        </p>
      ) : null}
      {c ? (
        c.candidates.length ? (
          <>
            <p className="g3d-menu__sub">
              Nobody has recorded{" "}
              {c.candidates.length === 1
                ? "this one"
                : c.candidates.length >= CANDIDATE_CAP
                  ? `the first ${c.candidates.length}`
                  : `these ${c.candidates.length}`}
              {c.knownSystems ? ` (${c.knownSystems} known left out)` : ""}:
            </p>
            <ul
              className={`g3d-exp-names ${EXP_LIST} tw:[&_li]:text-xs tw:[&_li]:flex tw:[&_li]:items-center tw:[&_li]:gap-[6px]`}
              data-testid="g3d-expedition-names"
            >
              {names.map((n) => (
                <li key={n}>
                  {n} <CopySystemButton system={n} />
                </li>
              ))}
            </ul>
            {c.candidates.length > CANDIDATES_SHOWN ? (
              <button type="button" className="btn-top-toggle" onClick={() => setAll((v) => !v)}>
                {all ? "Fewer" : `All ${c.candidates.length}`}
              </button>
            ) : null}
          </>
        ) : (
          <p className="dim">{b.name ? "Every system number here is already known." : "The sector has no known name, so its systems cannot be named."}</p>
        )
      ) : (
        <p className="dim">Listing its systems…</p>
      )}
    </div>
  );
}
