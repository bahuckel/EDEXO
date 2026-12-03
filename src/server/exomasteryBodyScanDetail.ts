/**
 * The body's own exomastery breakdown, from the DSS / journal alone: climate, body, surface, orbit and misc
 * traits and the crust (split out of exomasteryDetail.ts, 1.4.4 §4). Each block is a step that takes the
 * shared row builder, called in the order the rows' ids were always handed out.
 */
import type {
  ExomasteryCompositionGroupDTO,
  ExomasteryCompositionSummaryDTO,
  ExomasteryDetailDTO,
  ExomasteryStatDetailDTO,
  ExplorationScanRecord,
  PlanetScan,
} from "../shared/types.js";
import { journalPressureToAtm, journalSurfaceGravityToG } from "../shared/journalPhysics.js";
import {
  AU_METERS,
  SECONDS_PER_DAY,
  journalSolidPercentFromRaw,
  journalPercentNumber,
  crustMaterialValue,
  journalAtmosphereCompositionArray,
  journalCompositionObject,
  collectJournalMaterialElementNames,
  collectJournalSolidKeys,
} from "./exomasteryBodyValues.js";
import { formatExomasteryNum } from "./exomasteryFormat.js";

/** One journal-only row: no typical value, the reading or an em dash. */
type BodyScanRow = (
  path: string,
  label: string,
  disp: string,
  missing: boolean,
  kind?: ExomasteryStatDetailDTO["kind"],
  compact?: boolean,
) => ExomasteryStatDetailDTO;

/**
 * DSS / journal-only breakdown — same duplex/table shape as {@link buildExomasteryDetail},
 * “Typical (mode)” inactive (em dash). Climate block is temp + pressure + atmosphere gases; crust lists all journal materials & solids.
 */
export function buildBodyScanExomasteryDetail(
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
): ExomasteryDetailDTO {
  let idx = 0;
  const nid = () => `jr-${idx++}`;
  const row: BodyScanRow = (
    path: string,
    label: string,
    disp: string,
    missing: boolean,
    kind: ExomasteryStatDetailDTO["kind"] = "numeric",
    compact = false,
  ): ExomasteryStatDetailDTO => ({
    id: nid(),
    kind,
    chartPath: path,
    label,
    typicalDisplay: "—",
    currentDisplay: missing ? "—" : disp,
    isMissing: missing,
    diffPoints: null,
    diffRelativePercent: null,
    diffHuge: false,
    chevron: "none",
    compact,
  });

  const atmosphereClimateStats = bodyScanClimateStats(scan, rec, row);
  const bodyTraitStats = bodyScanBodyTraits(scan, rec, row);
  const surfaceTraitStats = bodyScanSurfaceTraits(scan, rec, row);
  const orbitTraitStats = bodyScanOrbitTraits(scan, rec, row);
  const miscTraitStats = bodyScanMiscTraits(scan, row);
  const compositionGroups = bodyScanCrustGroups(scan, rec, row);

  return {
    stats: [...bodyTraitStats, ...surfaceTraitStats, ...orbitTraitStats, ...miscTraitStats],
    compositionGroups,
    atmosphereClimateStats,
  };
}

function bodyScanClimateStats(
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  row: BodyScanRow,
): ExomasteryStatDetailDTO[] {
  const atmosphereClimateStats: ExomasteryStatDetailDTO[] = [];

  const temp = scan.SurfaceTemperature ?? rec?.surfaceTemperature;
  atmosphereClimateStats.push(
    row(
      "journal.climate.surface_temperature",
      "Surface temperature",
      temp != null ? `${temp.toFixed(2)} K` : "—",
      temp == null,
    ),
  );

  const press = scan.SurfacePressure ?? rec?.surfacePressure;
  const atm = press != null ? journalPressureToAtm(press) : null;
  atmosphereClimateStats.push(
    row(
      "journal.climate.surface_pressure",
      "Surface pressure",
      atm != null ? `${atm.toFixed(6)} atm` : "—",
      atm == null,
    ),
  );

  const rawGas = journalAtmosphereCompositionArray(scan, rec);
  if (rawGas) {
    for (const m of rawGas) {
      if (!m || typeof m !== "object") continue;
      const o = m as Record<string, unknown>;
      const name = String(o.Name ?? o.name ?? "").trim();
      const pct = journalPercentNumber(o.Percent ?? o.percent);
      if (!name || pct == null) continue;
      atmosphereClimateStats.push({
        ...row(
          `journal.climate.gas.${name.toLowerCase()}`,
          name,
          `${formatExomasteryNum(pct)}%`,
          false,
          "atmosphere",
          true,
        ),
      });
    }
  }
  return atmosphereClimateStats;
}

function bodyScanBodyTraits(
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  row: BodyScanRow,
): ExomasteryStatDetailDTO[] {
  const bodyTraitStats: ExomasteryStatDetailDTO[] = [];
  const rawG = scan.SurfaceGravity ?? rec?.surfaceGravity;
  const gEarth = rawG != null && Number.isFinite(rawG) ? journalSurfaceGravityToG(rawG) : null;
  bodyTraitStats.push(
    row(
      "journal.body.surface_gravity",
      "Gravity",
      gEarth != null ? `${gEarth.toFixed(3)} Earth g` : "—",
      gEarth == null,
    ),
  );

  const mass = scan.MassEM ?? rec?.massEM;
  bodyTraitStats.push(
    row(
      "journal.body.mass_em",
      "Earth masses",
      mass != null && Number.isFinite(mass) ? formatExomasteryNum(mass) : "—",
      mass == null || !Number.isFinite(mass),
    ),
  );

  const pClass = scan.PlanetClass ?? rec?.planetClass;
  bodyTraitStats.push(
    row("journal.body.planet_class", "Planet class", (pClass ?? "—").trim() || "—", !pClass?.trim()),
  );

  const atTyp = scan.AtmosphereType ?? rec?.atmosphereType ?? scan.Atmosphere ?? rec?.atmosphere;
  bodyTraitStats.push(
    row("journal.body.atmosphere_type", "Atmosphere type", (atTyp ?? "—").trim() || "—", !atTyp?.trim()),
  );

  const volc = scan.Volcanism ?? rec?.volcanism;
  bodyTraitStats.push(
    row("journal.body.volcanism", "Volcanism type", (volc ?? "—").trim() || "—", !volc?.trim()),
  );

  const bodyType = rec?.bodyType;
  bodyTraitStats.push(
    row("journal.body.body_type", "Type", (bodyType ?? "—").trim() || "—", !bodyType?.trim()),
  );

  const subCls = rec?.subclass;
  bodyTraitStats.push(
    row(
      "journal.body.subclass",
      "Sub type",
      subCls != null && Number.isFinite(subCls) ? String(subCls) : "—",
      subCls == null || !Number.isFinite(subCls),
    ),
  );

  const terra = scan.TerraformState ?? rec?.terraformState;
  bodyTraitStats.push(
    row("journal.body.terraform", "Terraform state", (terra ?? "—").trim() || "—", !terra?.trim()),
  );

  const rad = scan.radius ?? rec?.radius;
  bodyTraitStats.push(
    row(
      "journal.body.radius",
      "Radius",
      rad != null && Number.isFinite(rad) ? `${formatExomasteryNum(rad / 1000)} km` : "—",
      rad == null || !Number.isFinite(rad),
    ),
  );
  return bodyTraitStats;
}

function bodyScanSurfaceTraits(
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  row: BodyScanRow,
): ExomasteryStatDetailDTO[] {
  const surfaceTraitStats: ExomasteryStatDetailDTO[] = [];
  const tidal = scan.TidalLock ?? rec?.tidalLock;
  surfaceTraitStats.push(
    row(
      "journal.surface.tidal_lock",
      "Tidal lock",
      tidal === true ? "Yes" : tidal === false ? "No" : "—",
      tidal == null,
    ),
  );
  const foot = scan.WasFootfalled;
  if (foot !== undefined) {
    surfaceTraitStats.push(
      row("journal.surface.was_footfalled", "Surface footfall (scan flag)", foot ? "Yes" : "No", false),
    );
  }
  return surfaceTraitStats;
}

function bodyScanOrbitTraits(
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  row: BodyScanRow,
): ExomasteryStatDetailDTO[] {
  const orbitTraitStats: ExomasteryStatDetailDTO[] = [];
  const sma = scan.SemiMajorAxis ?? rec?.semiMajorAxis;
  orbitTraitStats.push(
    row(
      "journal.orbit.semi_major_axis",
      "Semi-major axis",
      sma != null && Number.isFinite(sma) ? `${formatExomasteryNum(sma / AU_METERS)} AU` : "—",
      sma == null || !Number.isFinite(sma),
    ),
  );
  const op = scan.OrbitalPeriod ?? rec?.orbitalPeriod;
  orbitTraitStats.push(
    row(
      "journal.orbit.orbital_period",
      "Orbital period",
      op != null && Number.isFinite(op) ? `${formatExomasteryNum(op / SECONDS_PER_DAY)} d` : "—",
      op == null || !Number.isFinite(op),
    ),
  );
  const ecc = scan.Eccentricity ?? rec?.eccentricity;
  orbitTraitStats.push(
    row(
      "journal.orbit.eccentricity",
      "Eccentricity",
      ecc != null && Number.isFinite(ecc) ? formatExomasteryNum(ecc) : "—",
      ecc == null || !Number.isFinite(ecc),
    ),
  );
  const inc = scan.OrbitalInclination ?? rec?.orbitalInclination;
  orbitTraitStats.push(
    row(
      "journal.orbit.inclination",
      "Orbital inclination",
      inc != null && Number.isFinite(inc) ? `${formatExomasteryNum(inc)} rad` : "—",
      inc == null || !Number.isFinite(inc),
    ),
  );
  const peri = scan.Periapsis ?? rec?.periapsis;
  orbitTraitStats.push(
    row(
      "journal.orbit.periapsis",
      "Periapsis",
      peri != null && Number.isFinite(peri) ? `${formatExomasteryNum(peri)} rad` : "—",
      peri == null || !Number.isFinite(peri),
    ),
  );
  const an = scan.AscendingNode ?? rec?.ascendingNode;
  orbitTraitStats.push(
    row(
      "journal.orbit.ascending_node",
      "Ascending node",
      an != null && Number.isFinite(an) ? `${formatExomasteryNum(an)} rad` : "—",
      an == null || !Number.isFinite(an),
    ),
  );
  const ma = scan.MeanAnomaly ?? rec?.meanAnomaly;
  orbitTraitStats.push(
    row(
      "journal.orbit.mean_anomaly",
      "Mean anomaly",
      ma != null && Number.isFinite(ma) ? `${formatExomasteryNum(ma)} rad` : "—",
      ma == null || !Number.isFinite(ma),
    ),
  );
  const rp = scan.RotationPeriod ?? rec?.rotationPeriod;
  orbitTraitStats.push(
    row(
      "journal.orbit.rotation_period",
      "Rotation period",
      rp != null && Number.isFinite(rp) ? `${formatExomasteryNum(rp / SECONDS_PER_DAY)} d` : "—",
      rp == null || !Number.isFinite(rp),
    ),
  );
  const ax = scan.AxialTilt ?? rec?.axialTilt;
  orbitTraitStats.push(
    row(
      "journal.orbit.axial_tilt",
      "Axial tilt",
      ax != null && Number.isFinite(ax) ? `${formatExomasteryNum(ax)} rad` : "—",
      ax == null || !Number.isFinite(ax),
    ),
  );
  const distLs = rec?.distanceFromArrivalLs;
  orbitTraitStats.push(
    row(
      "journal.orbit.distance_from_arrival",
      "Distance from arrival",
      distLs != null && Number.isFinite(distLs) ? `${formatExomasteryNum(distLs)} LS` : "—",
      distLs == null || !Number.isFinite(distLs),
    ),
  );
  return orbitTraitStats;
}

function bodyScanMiscTraits(scan: PlanetScan, row: BodyScanRow): ExomasteryStatDetailDTO[] {
  const miscTraitStats: ExomasteryStatDetailDTO[] = [];
  miscTraitStats.push(
    row(
      "journal.misc.system_address",
      "System address",
      typeof scan.SystemAddress === "number" ? String(scan.SystemAddress) : "—",
      typeof scan.SystemAddress !== "number",
    ),
  );
  miscTraitStats.push(row("journal.misc.body_id", "Body ID", String(scan.BodyID), false));
  return miscTraitStats;
}

function bodyScanCrustGroups(
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  row: BodyScanRow,
): ExomasteryCompositionGroupDTO[] {
  const matRows: ExomasteryStatDetailDTO[] = [];
  for (const name of collectJournalMaterialElementNames(scan, rec)) {
    const cur = crustMaterialValue(scan, rec, name);
    if (!cur.known) continue;
    matRows.push({
      ...row(
        `journal.crust.material.${name.toLowerCase()}`,
        name,
        `${formatExomasteryNum(cur.v ?? 0)}%`,
        false,
        "material",
        true,
      ),
    });
  }
  matRows.sort((a, b) => a.label.localeCompare(b.label));

  const solidJRows: ExomasteryStatDetailDTO[] = [];
  const comp = journalCompositionObject(scan, rec);
  if (comp) {
    for (const key of collectJournalSolidKeys(scan, rec)) {
      const rawV = comp[key];
      const v = typeof rawV === "number" && Number.isFinite(rawV) ? rawV : null;
      if (v == null) continue;
      const disp = journalSolidPercentFromRaw(key, v);
      solidJRows.push({
        ...row(
          `journal.crust.solid.${key.toLowerCase()}`,
          key,
          `${formatExomasteryNum(disp)}%`,
          false,
          "solid",
          true,
        ),
      });
    }
  }
  solidJRows.sort((a, b) => a.label.localeCompare(b.label));

  const crustCombined = [...solidJRows, ...matRows];
  const emptySummary: ExomasteryCompositionSummaryDTO = {
    overallMatchPercent: null,
    best: null,
    worst: null,
  };
  const compositionGroups: ExomasteryCompositionGroupDTO[] =
    crustCombined.length > 0
      ? [{ id: "crust", title: "Crust & surface", summary: emptySummary, rows: crustCombined }]
      : [];
  return compositionGroups;
}
