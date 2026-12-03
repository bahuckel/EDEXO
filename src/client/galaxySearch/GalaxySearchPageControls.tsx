/**
 * The Search the galaxy panel's controls on the classic map's page (GalaxySearchPanel.tsx, variant "page"): the
 * pickers, the evidence ticks and gravity floor of the possible search, the price floor of the recorded one.
 * Moved out of the component unchanged (1.4.4 §4).
 */
import { Select } from "../ui/Select";
import { MAX_CR, STEP_CR, sliderLabel } from "../galaxySearchShared";
import { fmtPct } from "@shared/format";
import type { GalaxySearchState } from "./useGalaxySearch";

export function GalaxySearchPageControls({ search }: { search: GalaxySearchState }) {
  const {
    genusDir,
    genusOptions,
    onGenus,
    speciesId,
    speciesOptions,
    setSpeciesId,
    possible,
    regionId,
    regionOptions,
    setRegionId,
    wantFss,
    setWantFss,
    wantDss,
    setWantDss,
    wantWalked,
    setWantWalked,
    minGravityOdds,
    setMinGravityOdds,
    priceLocked,
    minCr,
    setMinCr,
    needDss,
    setNeedDss,
    runPossible,
    run,
    busy,
    canScan,
    result,
    scan,
    clear,
  } = search;

  return (
    <div className="gsx-controls">
      <label className="gsx-field">
        Genus
        <Select value={genusDir} options={genusOptions} onChange={onGenus} />
      </label>

      <label className="gsx-field">
        Species
        <Select
          value={speciesId}
          options={speciesOptions}
          onChange={setSpeciesId}
          menuMinWidth={320}
        />
      </label>

      {possible ? (
        <>
          <label className="gsx-field">
            Region
            <Select
              value={String(regionId)}
              options={regionOptions}
              onChange={(v) => setRegionId(Number(v))}
            />
            {/*
            The reason the search is scoped at all, said where the choice is made. A region
            is seconds; the galaxy is forty-two of those and an answer nobody can act on.
          */}
            <span className="dim gsx-note">
              One region at a time — a few seconds each. The largest takes longest.
            </span>
          </label>

          {/*
          Three independent ticks, the owner's own design: *"I choose filters
          FSS/DSS/ScanOrganic as proof. If ScanOrganic is not selected it excludes them."*
          The first two describe a body, the third a system.
        */}
          <div className="gsx-field gsx-evidence" role="group" aria-label="What evidence to allow">
            <span>Include</span>
            <label className="gsx-check">
              <input
                type="checkbox"
                checked={wantFss}
                onChange={(e) => setWantFss(e.target.checked)}
              />
              Signals only
            </label>
            <label className="gsx-check">
              <input
                type="checkbox"
                checked={wantDss}
                onChange={(e) => setWantDss(e.target.checked)}
              />
              Already probed
            </label>
            <label className="gsx-check">
              <input
                type="checkbox"
                checked={wantWalked}
                onChange={(e) => setWantWalked(e.target.checked)}
              />
              Already walked
            </label>
            <span className="dim gsx-note">
              An FSS counted signals and nobody followed it up; a probed body already has its genus; a
              walked system has a species somebody logged on foot.
            </span>
          </div>
          {/*
          The gravity floor.

          A separate question from the evidence ticks: those ask what is known about a body,
          this asks how often a body like it turns out to have anything growing on it. Off by
          default, and the figure is shown on every row whether or not it filters, so the
          curve can be read before it is trusted.
        */}
          <div className="gsx-field gsx-gravity">
            <span>
              Biology likely by gravity{" "}
              <strong className="gsx-price-value">
                {minGravityOdds > 0 ? `at least ${fmtPct(minGravityOdds)}` : "any"}
              </strong>
            </span>
            <input
              className="gsx-slider"
              type="range"
              min={0}
              max={90}
              step={10}
              value={minGravityOdds}
              onChange={(e) => setMinGravityOdds(Number(e.target.value))}
              aria-label="Least likely body to list, by gravity"
            />
            <span className="dim gsx-note">
              From this commander&rsquo;s journals: of landable bodies with an atmosphere, every one
              below 0.25 g carried biology and none above 0.65 g did. Signal presence, not species —
              and his flying, not a survey of the galaxy.
            </span>
          </div>
        </>
      ) : (
        <>
          <div className={`gsx-field gsx-price${priceLocked ? " gsx-price--locked" : ""}`}>
            <span>
              System worth at least <strong className="gsx-price-value">{sliderLabel(minCr)}</strong>
            </span>
            <input
              type="range"
              className="gsx-slider"
              min={0}
              max={MAX_CR}
              step={STEP_CR}
              value={minCr}
              disabled={priceLocked}
              onChange={(e) => setMinCr(Number(e.target.value))}
              aria-label="Minimum system value in credits"
            />
            {/*
            Said out loud rather than left as a greyed control. A commander who picked a
            species and then found the price ignored would reasonably think the search was
            broken.
          */}
            {priceLocked ? (
              <span className="dim gsx-note">
                A named species already has a price — clear it to filter by value.
              </span>
            ) : (
              <span className="dim gsx-note">
                Everything the codex knows there, at list price. Five times that if nobody has landed
                yet.
              </span>
            )}
          </div>

          <label className="gsx-field gsx-check">
            <input type="checkbox" checked={needDss} onChange={(e) => setNeedDss(e.target.checked)} />
            Mapped only
            <span className="dim gsx-note">
              Somebody has probed a body here, so the genus is known.
            </span>
          </label>
        </>
      )}

      <button
        type="button"
        className="gsx-go"
        onClick={() => void (possible ? runPossible() : run())}
        disabled={busy || (possible && !canScan)}
      >
        {busy ? "Searching…" : "Search"}
      </button>
      {result || scan ? (
        <button type="button" className="gsx-clear" onClick={clear}>
          Clear
        </button>
      ) : null}
    </div>
  );
}
