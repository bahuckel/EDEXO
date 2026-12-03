/**
 * The Search the galaxy panel's controls as the 3D map's menu rows (GalaxySearchPanel.tsx, variant "menu"). Moved
 * out of the component unchanged (1.4.4 §4).
 */
import { Select } from "../ui/Select";
import { MenuRow, MenuToggle } from "../galaxy3d/G3dMenu";
import { MAX_CR, STEP_CR, sliderLabel } from "../galaxySearchShared";
import { fmtPct } from "@shared/format";
import type { GalaxySearchState } from "./useGalaxySearch";

export function GalaxySearchMenuControls({ search }: { search: GalaxySearchState }) {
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

  /* The same controls as rows: the label on the left, the value in its box on the right. */
  return (
    <div className="g3d-menu__rows gsx-menu">
      <MenuRow label="Genus" hint="The genus to look for; Any genus searches them all">
        <Select
          className="g3d-row__val g3d-row__select"
          ariaLabel="Genus"
          value={genusDir}
          options={genusOptions}
          onChange={onGenus}
        />
      </MenuRow>
      <MenuRow
        label="Species"
        hint="One species of the genus, with its list price and how many systems have it"
      >
        <Select
          className="g3d-row__val g3d-row__select"
          ariaLabel="Species"
          value={speciesId}
          options={speciesOptions}
          onChange={setSpeciesId}
          menuMinWidth={320}
        />
      </MenuRow>
      {possible ? (
        <>
          <MenuRow
            label="Region"
            hint="One region at a time — a few seconds each. The largest takes longest."
          >
            <Select
              className="g3d-row__val g3d-row__select"
              ariaLabel="Region"
              value={String(regionId)}
              options={regionOptions}
              onChange={(v) => setRegionId(Number(v))}
            />
          </MenuRow>
          <p className="g3d-menu__sub">Include</p>
          <MenuToggle
            label="Signals only"
            hint="Bodies an FSS counted signals on, and nobody followed up"
            on={wantFss}
            set={setWantFss}
          />
          <MenuToggle
            label="Already probed"
            hint="Bodies somebody mapped with probes: their genus is known"
            on={wantDss}
            set={setWantDss}
          />
          <MenuToggle
            label="Already walked"
            hint="Systems with a species somebody logged on foot"
            on={wantWalked}
            set={setWantWalked}
          />
          <MenuRow
            label="Biology likely by gravity"
            hint="From your journals: of landable bodies with an atmosphere, every one below 0.25 g carried biology and none above 0.65 g did. Signal presence, not species."
          >
            <input
              className="g3d-row__range"
              type="range"
              min={0}
              max={90}
              step={10}
              value={minGravityOdds}
              onChange={(e) => setMinGravityOdds(Number(e.target.value))}
              aria-label="Least likely body to list, by gravity"
            />
            <span className="g3d-row__num">{minGravityOdds > 0 ? `≥ ${fmtPct(minGravityOdds)}` : "any"}</span>
          </MenuRow>
        </>
      ) : (
        <>
          <MenuRow
            label="Worth at least"
            hint={
              priceLocked
                ? "A named species already has a price — clear it to filter by value."
                : "Everything the codex knows in the system, at list price. Five times that if nobody has landed yet."
            }
          >
            <input
              type="range"
              className="g3d-row__range"
              min={0}
              max={MAX_CR}
              step={STEP_CR}
              value={minCr}
              disabled={priceLocked}
              onChange={(e) => setMinCr(Number(e.target.value))}
              aria-label="Minimum system value in credits"
            />
            <span className="g3d-row__num">{sliderLabel(minCr)}</span>
          </MenuRow>
          <MenuToggle
            label="Mapped only"
            hint="Somebody has probed a body here, so the genus is known"
            on={needDss}
            set={setNeedDss}
          />
        </>
      )}
      <div className="g3d-row g3d-row--buttons">
        <button
          type="button"
          className="g3d-btn g3d-btn--on"
          onClick={() => void (possible ? runPossible() : run())}
          disabled={busy || (possible && !canScan)}
        >
          {busy ? "Searching…" : "Search"}
        </button>
        {result || scan ? (
          <button type="button" className="g3d-btn ui-btn ui-btn--secondary ui-btn--sm" onClick={clear}>
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}
