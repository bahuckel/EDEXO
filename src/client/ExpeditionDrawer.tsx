/**
 * The expedition planner on the galaxy map (plan 2.5, 2026-10-11): where to go for first footfalls in space
 * nobody has recorded. The drawer asks `/api/expedition/field` for the boxels around the ship (or the
 * selected point), lists the best by credits per jump (or a species' bodies per jump), and builds a plan
 * from `/api/expedition/plan`; the map draws the boxels as a marker layer coloured by rank and the plan as a
 * line. A selected boxel's card lists the system names nobody has recorded (`/api/expedition/boxel`).
 */
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import type { ExpeditionBoxelDTO, ExpeditionFieldDTO, ExpeditionPlanDTO, KnownBodiesStatusDTO } from "@shared/dto/expedition";
import { fmtLy } from "@shared/format";
import { lookupSourceName } from "@shared/lookupSource";
import type { GalaxyFindDTO } from "@shared/dto/galaxy";
import { G3D_HELP, MenuHead, MenuRow } from "./galaxy3d/G3dMenu";
import { PickList, type PickOption } from "./galaxy3d/PickList";
import { crShort } from "./expeditionFocus";
import { DraftNumber } from "./options/DraftNumber";
import { ExpeditionKnownBodies } from "./ExpeditionKnownBodies";
import { ExpeditionWolfRayets } from "./ExpeditionWolfRayets";
import {
  heliumStatus,
  HeliumRows,
  knownOnlyParams,
  KnownOnlyRows,
  NameAndOpenRows,
  namedWords,
  readKnownOnly,
  saveKnownOnly,
  searchedWhere,
  SearchNotes,
  systemsWords,
  type HeliumFirst,
} from "./ExpeditionSearchRows";
import { jsonOrNull } from "./http";
import { FROM_NAME_SHORT } from "@shared/fromNameWords";
import { heliumShort } from "@shared/heliumWords";
import { STAR_FAMILY_LABEL, STAR_FAMILY_ORDER, starTargetWords, type StarFamily } from "@shared/starGroups";

/*
  The map focus and crShort live in expeditionFocus.ts (audit 2026-10-22), so the header's "Next boxel" does not load
  this drawer; re-exported for the galaxy map and the tests, which import them from here.
*/
export { EXPEDITION_FOCUS_EVENT, crShort, takeExpeditionFocus } from "./expeditionFocus";

export type Xyz = { x: number; y: number; z: number };

/*
  The drawer's own look in tw: utilities (plan 3.4, 2026-10-12): no rules of its own in galaxy-3d.css.
  The g3d-menu / g3d-panel frame is shared with the other drawers and keeps its rules; the g3d-exp-*
  names stay as hooks. Hover / focus as [&:hover], not hover:, which only applies with a mouse.
*/
export const EXP_LIST = "tw:list-none tw:m-[4px_0_0] tw:p-0 tw:grid tw:gap-[3px]";
const EXP_GO =
  "g3d-exp-row__go tw:grid tw:gap-[1px] tw:text-left tw:p-[4px_6px] tw:[background:var(--accent-a06)] tw:[border:1px_solid_var(--accent-a15)] tw:text-text tw:[font:inherit] tw:cursor-pointer tw:min-w-0 tw:[&:hover]:[border-color:var(--accent)] tw:[&:hover]:[background:var(--accent-a15)] tw:[&:focus-visible]:[border-color:var(--accent)] tw:[&:focus-visible]:[background:var(--accent-a15)]";

const RADII = [250, 500, 1000, 2000, 3000];
// Owner, 2026-10-12: "10 M a jump is nothing"; commanders look from 50 M and 100 M.
const MIN_PER_JUMP = [0, 5, 10, 25, 50, 100];
const LIST_ROWS = 12;
const ROUTE_WIDTHS = [100, 250, 500, 1000];
/** A whole-galaxy hunt's boxels (server: GALAXY_CODES): the target's commonest, or one or both by hand. */
const GALAXY_CODE_CHOICES: { value: string; label: string }[] = [
  { value: "", label: "Where it is commonest" },
  { value: "h", label: "h boxels (1,280 ly)" },
  { value: "g", label: "g boxels (640 ly)" },
  { value: "gh", label: "g and h" },
];
/** "known": bodies somebody scanned that nobody has walked on (EDEXO-API, plan-galaxy-search-11122026). */
type Mode = "sphere" | "route" | "galaxy" | "known";

type LookFor = "exobio" | "bodies" | "stars" | "helium" | "systems";
interface EndPoint {
  name: string;
  x: number;
  y: number;
  z: number;
  note?: string;
}
interface TargetsDTO {
  bodies: { key: string; label: string; unit: string }[];
  stars: { name: string; systems: number; family?: StarFamily }[];
  /** The "all of a family" targets (`group:wolf-rayet`), absent from older servers. */
  starGroups?: { name: string; label: string; systems: number }[];
}
const fmtCount = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/** The HUD's Hunt line goes (owner 2026-12-04: it stayed after the plan was cleared); the next whole-galaxy search sets it again. */
function stopHudHunt(): void {
  void fetch("/api/expedition/hunt/stop", { method: "POST" }).catch(() => undefined);
}

/**
 * The Stars filter (owner 2026-12-04: "Wolf-Rayet - all", "group star types based on type"): the whole families first,
 * then every type under its family (the family in its note, so "wolf" finds them all), commonest first inside one.
 */
export function starOptions(targets: Pick<TargetsDTO, "stars" | "starGroups"> | null): PickOption[] {
  if (!targets) return [];
  const groups = (targets.starGroups ?? []).map((g) => ({
    value: g.name,
    label: g.label,
    note: `every type · ${fmtCount(g.systems)} known`,
    group: "Every type of a family",
  }));
  const rank = (f: StarFamily | undefined) => STAR_FAMILY_ORDER.indexOf(f ?? "other");
  const types = [...targets.stars]
    .sort((a, b) => rank(a.family) - rank(b.family) || b.systems - a.systems)
    .map((t) => ({
      value: t.name,
      label: t.name,
      note: `${STAR_FAMILY_LABEL[t.family ?? "other"]} · ${fmtCount(t.systems)} known`,
      group: STAR_FAMILY_LABEL[t.family ?? "other"],
    }));
  return [...groups, ...types];
}
export const CANDIDATES_SHOWN = 12;

/** What a boxel is ranked by: credits per jump, the species' bodies per jump in target-species mode, or its helium. */
export function expeditionScore(b: ExpeditionBoxelDTO, species: boolean): number {
  if (b.helium) return b.helium.pct;
  if (b.matchesPerJump != null) return b.matchesPerJump;
  return species ? (b.speciesBodies ?? 0) / Math.max(1, b.jumps) : b.evPerJump;
}

/** Worth thresholds for "Systems" (millions): what a system pays a first discoverer, exobiology included. */
export const WORTH_M = [5, 10, 20, 50];

const BODY_WORDS: Record<string, string> = {
  elw: "systems with an Earth-like world",
  ww: "systems with a water world",
  aw: "systems with an ammonia world",
  hrgg: "systems with a helium-rich gas giant",
  gg: "gas giants",
};

/**
 * What a field looked for, in words, for its rows and the map's hover card (plan 5.2): "systems with an
 * Earth-like world", "systems with a Neutron Star", "systems worth 10 M or more"; null for exobiology.
 */
export function targetLabelOf(target: string | undefined): string | null {
  if (!target || target === "exobio") return null;
  const at = target.indexOf(":");
  const kind = target.slice(0, at);
  const rest = target.slice(at + 1);
  if (kind === "body") return BODY_WORDS[rest] ?? rest;
  if (kind === "star") return `systems with a ${starTargetWords(rest)}`;
  if (kind === "value") return `systems worth ${rest} M or more`;
  if (kind === "helium") return "helium";
  return null;
}

const LOW: [number, number, number] = [0.36, 0.27, 0.62];
const HIGH: [number, number, number] = [1, 0.78, 0.22];

/** Dim violet for the field's worst to amber for its best, by rank (the values span decades). */
export function expeditionColours(field: ExpeditionFieldDTO): Map<string, [number, number, number]> {
  const species = !!field.species;
  const ranked = [...field.boxels].sort((a, b) => expeditionScore(a, species) - expeditionScore(b, species));
  const out = new Map<string, [number, number, number]>();
  ranked.forEach((b, i) => {
    const t = ranked.length > 1 ? i / (ranked.length - 1) : 1;
    out.set(b.key, [LOW[0] + (HIGH[0] - LOW[0]) * t, LOW[1] + (HIGH[1] - LOW[1]) * t, LOW[2] + (HIGH[2] - LOW[2]) * t]);
  });
  return out;
}

/** Marker size by the systems a boxel holds: 5 px for a handful, 13 for thousands. */
export function expeditionSize(b: ExpeditionBoxelDTO): number {
  return Math.round(5 + Math.min(8, Math.log10(Math.max(1, b.systems)) * 2.4));
}

function boxelLine(b: ExpeditionBoxelDTO, species: boolean, targetLabel: string | null = null): string {
  if (b.helium) return `${heliumShort(b.helium)} · ${b.proven ? "" : "about "}${systemsWords(b)}`;
  const genera = b.topGenera.map((g) => g.genus).join(", ");
  if (b.matches != null)
    return `≈${b.matches < 10 ? b.matches.toFixed(2) : Math.round(b.matches)} ${targetLabel ?? "matches"}${
      b.countFrom === "predictor" ? " (star predictor)" : ""
    } · ${b.jumps} jumps${b.proven ? ` · ${systemsWords(b)}` : ""}`;
  return species
    ? `${(b.speciesBodies ?? 0).toFixed(2)} bodies expected · ${b.jumps} jumps${b.proven ? ` · ${systemsWords(b)}` : ""}`
    : `${crShort(b.evPerJump)} CR per jump · ${systemsWords(b)}${genera ? ` · ${genera}` : ""}`;
}

/**
 * Its share nobody has flown: the estimate less what is known — his own systems, or the ones flown without biology
 * plus the ones with biology recorded, whichever is more (his are among them).
 */
export function unflownShare(b: ExpeditionBoxelDTO): number {
  if (!(b.systems > 0)) return 0;
  return Math.max(0, b.systems - Math.max(b.visited, (b.barren ?? 0) + b.recorded)) / b.systems;
}

/** What Spansh said of a whole-galaxy hunt's boxel: the systems it knows there, and the target already found. */
export function spanshLine(b: ExpeditionBoxelDTO): string {
  if (!b.spansh) return "";
  const found = b.spansh.found ? ` · ${b.spansh.found} already found` : "";
  const whole = b.spansh.whole ? ` · ${b.spansh.whole.toLocaleString("en-US")} fully explored` : "";
  return ` · ${lookupSourceName(b.spansh.source)}: ${b.spansh.known.toLocaleString("en-US")} known${found}${whole}`;
}

/** While the nearest boxels are being looked up on Spansh, the hunt is asked again this often. */
const LOOKUP_POLL_MS = 15_000;
/** While EDEXO-API is still saying which boxels are known: the ask itself waits for its answers. */
const KNOWN_POLL_MS = 1_000;

/** Where a boxel is: its distance from the ship, or on a route the detour of going by it. */
function whereOf(b: ExpeditionBoxelDTO): string {
  if (b.detourLy != null) return `${fmtLy(b.detourLy)} off the route`;
  // The boxel the ship is in, kept past the radius (§4g): its distance is to its centre.
  return b.here ? `${fmtLy(b.distanceLy)} to its centre, you are in it` : fmtLy(b.distanceLy);
}

/** The hover card's lines for one boxel. */
export function expeditionTip(
  b: ExpeditionBoxelDTO,
  species: boolean,
  targetLabel: string | null = null,
): { title: string; line: string; note: string } {
  return {
    title: b.name ?? `${b.code} boxel (unnamed sector)`,
    line: `${whereOf(b)} · ${boxelLine(b, species, targetLabel)}`,
    note: `${Math.round(b.pBio * 1000) / 10} % of systems with biology · ${b.recorded} recorded${b.barren ? ` · ${b.barren} flown without biology` : ""}${b.visited ? ` · ${b.visited} yours` : ""} · click for its systems`,
  };
}

export function ExpeditionDrawer({
  ship,
  selected,
  field,
  setField,
  planKeys,
  setPlanKeys,
  plan,
  setPlan,
  onFocus,
  onFly,
}: {
  ship: Xyz | null;
  /** The map's selected point, when "from" is set to it. */
  selected: Xyz | null;
  field: ExpeditionFieldDTO | null;
  setField: (f: ExpeditionFieldDTO | null) => void;
  planKeys: string[];
  setPlanKeys: Dispatch<SetStateAction<string[]>>;
  plan: ExpeditionPlanDTO | null;
  setPlan: (p: ExpeditionPlanDTO | null) => void;
  onFocus: (b: ExpeditionBoxelDTO) => void;
  /** Show a point on the map (a known body's system). */
  onFly?: (p: Xyz) => void;
}) {
  // 500 ly, as the header's "Next boxel" scores: c boxels count up to here, so its pick is in this list.
  const [radius, setRadius] = useState(500);
  const [fromSelected, setFromSelected] = useState(false);
  const [species, setSpecies] = useState("");
  const [minM, setMinM] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [speciesList, setSpeciesList] = useState<{ id: string; name: string; genus: string }[]>([]);
  // Plan 5.2 (owner, 2026-10-12): a sphere or a route to a system, and what to look for.
  const [mode, setMode] = useState<Mode>("sphere");
  // The HUD's hunt stopped (button, Clear plan): the drawer's own asks no longer set it again until the search changes.
  const [hudOff, setHudOff] = useState(false);
  const stopHunt = () => {
    setHudOff(true);
    stopHudHunt();
  };
  const [galaxyCodes, setGalaxyCodes] = useState("");
  // Bumped while Spansh look-ups of a whole-galaxy hunt are still coming, so the field is asked again.
  const [poll, setPoll] = useState(0);
  const [end, setEnd] = useState<EndPoint | null>(null);
  const [widthLy, setWidthLy] = useState(250);
  const [lookFor, setLookFor] = useState<LookFor>("exobio");
  const [bodyKind, setBodyKind] = useState("elw");
  const [starType, setStarType] = useState("Neutron Star");
  // A Stars hunt flies the whole boxel or only the names of n % or more (owner 2026-12-04), kept on this PC.
  const [visitMode, setVisitMode] = useState<"whole" | "likely">(() => (readVisit().mode));
  const [visitPct, setVisitPct] = useState(() => readVisit().pct);
  useEffect(() => saveVisit(visitMode, visitPct), [visitMode, visitPct]);
  const visit = lookFor === "stars" && visitMode === "likely" ? String(visitPct) : "";
  const [worthM, setWorthM] = useState(10);
  const [heliumMin, setHeliumMin] = useState(29.5);
  const [heliumFirst, setHeliumFirst] = useState<HeliumFirst>("near");
  const [name, setName] = useState("");
  // "Not fully explored only": on for a helium search until it is switched off, off for the others until switched on.
  const [openOnly, setOpenOnly] = useState<boolean | null>(null);
  const open = openOnly ?? lookFor === "helium";
  const [knownOnly, setKnownOnly] = useState(readKnownOnly);
  useEffect(() => saveKnownOnly(knownOnly), [knownOnly]);
  const knownParams = knownOnlyParams(knownOnly);
  const knownKey = Object.values(knownParams).join();
  // Which boxels a whole-galaxy search takes follows from a helium reading or a name, so its Boxels row goes.
  const askCodes = mode === "galaxy" && lookFor !== "helium" && !name ? galaxyCodes : "";
  const [targets, setTargets] = useState<TargetsDTO | null>(null);
  const [suggested, setSuggested] = useState<EndPoint[]>([]);
  const [found, setFound] = useState<EndPoint[]>([]);
  const [endQuery, setEndQuery] = useState("");
  // A route starts at the ship, as its suggestions and its plan do; the others can start at the selected point.
  const from = fromSelected && selected && mode !== "route" ? selected : ship;
  // "Known bodies, first footfall open" is offered only while EDEXO-API is online and asked (Options' Look-ups).
  const [known, setKnown] = useState<KnownBodiesStatusDTO | null>(null);
  useEffect(() => {
    void fetch("/api/expedition/known-bodies/status")
      .then(jsonOrNull<KnownBodiesStatusDTO>)
      .then((j: KnownBodiesStatusDTO | null) => setKnown(j))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (mode === "known" && known && !known.offered) setMode("sphere");
  }, [mode, known]);
  const speciesOptions = useMemo<PickOption[]>(
    () => [{ value: "", label: "Any (credits)" }, ...speciesList.map((s) => ({ value: s.id, label: s.name, note: s.genus }))],
    [speciesList],
  );

  useEffect(() => {
    void fetch("/api/species-encyclopedia")
      .then(jsonOrNull<{ species?: { entry: { id: string; displayName: string; genus?: string } }[] }>)
      .then((j: { species?: { entry: { id: string; displayName: string; genus?: string } }[] } | null) =>
        setSpeciesList(
          (j?.species ?? [])
            .map((s) => ({ id: s.entry.id, name: s.entry.displayName, genus: s.entry.genus ?? "" }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      )
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void fetch("/api/expedition/targets")
      .then(jsonOrNull<TargetsDTO>)
      .then((j: TargetsDTO | null) => j && setTargets(j))
      .catch(() => undefined);
  }, []);
  // End systems to offer: eight directions round the ship, 2,000 and 5,000 ly out (real systems).
  const shipKey = ship ? `${Math.round(ship.x / 50)},${Math.round(ship.y / 50)},${Math.round(ship.z / 50)}` : "";
  useEffect(() => {
    if (mode !== "route" || !ship) return;
    const ac = new AbortController();
    const at = (d: number) =>
      fetch(`/api/expedition/ends?distance=${d}&x=${ship.x}&y=${ship.y}&z=${ship.z}`, { signal: ac.signal })
        .then(jsonOrNull<{ ends?: (EndPoint & { direction: string; distanceLy: number })[] }>)
        .then((j: { ends?: (EndPoint & { direction: string; distanceLy: number })[] } | null) =>
          (j?.ends ?? []).map((e) => ({ name: e.name, x: e.x, y: e.y, z: e.z, note: `${e.direction} · ${fmtLy(e.distanceLy)}` })),
        );
    void Promise.all([at(2000), at(5000)])
      .then(([a, b]) => {
        // In a sparse direction 2,000 and 5,000 ly can find the same system: once.
        if (!ac.signal.aborted) setSuggested([...a, ...b].filter((e, i, all) => all.findIndex((o) => o.name === e.name) === i));
      })
      .catch(() => undefined);
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, shipKey]);
  // A typed end system: the galaxy map's own search.
  useEffect(() => {
    const q = endQuery.trim();
    if (q.length < 2) {
      setFound([]);
      return;
    }
    const ac = new AbortController();
    const t = window.setTimeout(() => {
      void fetch(`/api/galaxy/find?q=${encodeURIComponent(q)}`, { signal: ac.signal })
        .then(jsonOrNull<GalaxyFindDTO>)
        .then((j: GalaxyFindDTO | null) => {
          if (ac.signal.aborted) return;
          setFound(
            (j?.systems ?? []).slice(0, 30).map((x) => ({
              name: x.name,
              x: x.x,
              y: x.y,
              z: x.z,
              note:
                [x.fromName ? FROM_NAME_SHORT : null, ship ? fmtLy(Math.hypot(x.x - ship.x, x.y - ship.y, x.z - ship.z)) : null]
                  .filter(Boolean)
                  .join(" · ") || undefined,
            })),
          );
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      ac.abort();
      window.clearTimeout(t);
    };
  }, [endQuery, ship]);
  const endOptions = useMemo<PickOption[]>(() => {
    const list = endQuery.trim().length >= 2 ? found : suggested;
    return list.map((e) => ({ value: e.name, label: e.name, note: e.note }));
  }, [endQuery, found, suggested]);
  const target =
    lookFor === "bodies"
      ? `body:${bodyKind}`
      : lookFor === "stars"
        ? `star:${starType}`
        : lookFor === "helium"
          ? `helium:${heliumMin}`
          : lookFor === "systems"
            ? `value:${worthM}`
            : "";
  const route = mode === "route" && end ? end : null;

  // Scored again when an input changes; the server caches a field for ten minutes.
  const fromKey = from ? `${Math.round(from.x)},${Math.round(from.y)},${Math.round(from.z)}` : "";
  // A Wolf-Rayet hunt: the nearest predicted first-discovery Wolf-Rayets too.
  const wolfRayet = lookFor === "stars" && /^(group:)?wolf-rayet/i.test(starType);
  useEffect(() => {
    if (!from) return;
    // Known bodies are not boxels: their own list (ExpeditionKnownBodies), no boxels on the map.
    if (mode === "known") {
      setField(null);
      return;
    }
    // A route waits for its end.
    if (mode === "route" && !end) {
      setField(null);
      return;
    }
    const ac = new AbortController();
    setBusy(true);
    setError(null);
    const q = new URLSearchParams({
      x: String(from.x),
      y: String(from.y),
      z: String(from.z),
      radius: String(radius),
      limit: "500",
      ...(mode === "galaxy" ? { galaxy: "1", ...(askCodes ? { codes: askCodes } : {}) } : {}),
      ...(lookFor === "exobio" && species ? { species } : {}),
      ...(target ? { target } : {}),
      ...(visit ? { visit } : {}),
      ...(name ? { name } : {}),
      ...(open ? { open: "1" } : {}),
      ...knownParams,
      ...(lookFor === "helium" && heliumFirst === "high" ? { first: "high" } : {}),
      ...(hudOff ? { hud: "0" } : {}),
      ...(route ? { toX: String(route.x), toY: String(route.y), toZ: String(route.z), width: String(widthLy) } : {}),
    });
    void fetch(`/api/expedition/field?${q}`, { signal: ac.signal })
      .then(async (r) => {
        const j = (await r.json()) as ExpeditionFieldDTO & { error?: string };
        if (!r.ok) throw new Error(j.error ?? r.statusText);
        setField(j);
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!ac.signal.aborted) setBusy(false);
      });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromKey, radius, species, lookFor, target, route?.name, widthLy, mode, askCodes, poll, hudOff, visit, name, open, heliumFirst, knownKey]);
  // A new whole-galaxy search is a new hunt: the HUD shows it again.
  useEffect(() => setHudOff(false), [target, askCodes, lookFor, name, open, heliumFirst, knownKey]);
  const lookupsQueued = field?.lookups?.queued ?? 0;
  // Counted from the end of each ask, a failed one too: that one brings no new field, and the asking would end with it.
  const askAgainMs = field?.knownAsk === "asking" ? KNOWN_POLL_MS : lookupsQueued ? LOOKUP_POLL_MS : 0;
  useEffect(() => {
    if (!askAgainMs || busy) return;
    const t = window.setTimeout(() => setPoll((n) => n + 1), askAgainMs);
    return () => window.clearTimeout(t);
  }, [askAgainMs, field, busy]);

  useEffect(() => {
    if (!planKeys.length || !ship) {
      setPlan(null);
      return;
    }
    const ac = new AbortController();
    const q = new URLSearchParams({ stops: planKeys.join(";"), x: String(ship.x), y: String(ship.y), z: String(ship.z) });
    void fetch(`/api/expedition/plan?${q}`, { signal: ac.signal })
      .then(jsonOrNull<ExpeditionPlanDTO>)
      .then((j: ExpeditionPlanDTO | null) => {
        if (!ac.signal.aborted) setPlan(j);
      })
      .catch(() => undefined);
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKeys.join(";"), ship ? `${Math.round(ship.x)},${Math.round(ship.y)},${Math.round(ship.z)}` : ""]);

  const isSpecies = !!field?.species;
  const isTarget = !!field?.target && field.target !== "exobio";
  const label = targetLabelOf(field?.target);
  const rows = useMemo(
    () => (field?.boxels ?? []).filter((b) => isSpecies || isTarget || b.evPerJump >= minM * 1e6).slice(0, LIST_ROWS),
    [field, minM, isSpecies, isTarget],
  );
  const toggle = (key: string) => setPlanKeys((keys) => (keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key].slice(0, 20)));

  const typeRow = (
    <MenuRow
      label="Type"
      hint="A sphere round your ship (or the selected point), a route to a system (the boxels along the way), every big boxel in the galaxy, nearest first, or the known bodies nobody has walked on yet (EDEXO-API)"
    >
      <select
        className="g3d-select g3d-row__val"
        value={mode}
        onChange={(e) => {
          const next = e.target.value as Mode;
          if (mode === "galaxy" && next !== "galaxy") stopHunt();
          // Leaving Known bodies: its HUD line goes too.
          if (mode === "known" && next !== "known") stopHudHunt();
          setMode(next);
        }}
        aria-label="Type"
      >
        <option value="sphere">Sphere</option>
        <option value="route">To a system</option>
        <option value="galaxy">Whole galaxy</option>
        {known?.offered || mode === "known" ? <option value="known">Known bodies</option> : null}
      </select>
    </MenuRow>
  );
  const fromRow = (
    <MenuRow label="From" hint="Score the boxels around your ship, or around the point selected on the map">
      <select
        className="g3d-select g3d-row__val"
        value={fromSelected ? "selected" : "ship"}
        onChange={(e) => setFromSelected(e.target.value === "selected")}
        aria-label="From"
      >
        <option value="ship">Your ship</option>
        <option value="selected" disabled={!selected}>
          Selected point
        </option>
      </select>
    </MenuRow>
  );

  if (mode === "known")
    return (
      <aside className="g3d-drawer g3d-menu g3d-plan" aria-label="Expedition" data-testid="g3d-expedition">
        <MenuHead title="Expedition" help={G3D_HELP.expedition} />
        <div className="g3d-menu__section g3d-menu__section--first">
          {typeRow}
          {fromRow}
        </div>
        <ExpeditionKnownBodies from={from} onFly={onFly} />
      </aside>
    );

  return (
    <aside className="g3d-drawer g3d-menu g3d-plan" aria-label="Expedition" data-testid="g3d-expedition">
      <MenuHead title="Expedition" help={G3D_HELP.expedition} />
      <div className="g3d-menu__section g3d-menu__section--first">
        {typeRow}
        {mode === "sphere" || mode === "galaxy" ? (
          <>
            {fromRow}
            {mode === "sphere" ? (
              <MenuRow label="Radius" hint="How far out to score boxels (the smallest boxels drop out past their limit)">
                <select className="g3d-select g3d-row__val" value={radius} onChange={(e) => setRadius(Number(e.target.value))} aria-label="Radius">
                  {RADII.map((r) => (
                    <option key={r} value={r}>
                      {r.toLocaleString("en-US")} ly
                    </option>
                  ))}
                </select>
              </MenuRow>
            ) : lookFor === "helium" || name ? null : (
              <MenuRow
                label="Boxels"
                hint="Which boxels of the whole galaxy to score: by default the size where what you look for is commonest (Wolf-Rayet stars and black holes: h)"
              >
                <select className="g3d-select g3d-row__val" value={galaxyCodes} onChange={(e) => setGalaxyCodes(e.target.value)} aria-label="Boxels">
                  {GALAXY_CODE_CHOICES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </MenuRow>
            )}
          </>
        ) : (
          <>
            <PickList
              label="To"
              hint="The end of the route: a system from the galaxy map's search, or one of the suggestions in eight directions round you"
              value={end?.name ?? ""}
              valueLabel={end?.name ?? "Choose a system"}
              options={endOptions}
              onQuery={setEndQuery}
              onChange={(name) => {
                const e = [...found, ...suggested].find((x) => x.name === name);
                if (e) setEnd(e);
              }}
              placeholder="Search a system, or pick a suggestion"
            />
            <MenuRow label="Corridor" hint="How far either side of the line from you to the end a boxel may lie">
              <select className="g3d-select g3d-row__val" value={widthLy} onChange={(e) => setWidthLy(Number(e.target.value))} aria-label="Corridor">
                {ROUTE_WIDTHS.map((w) => (
                  <option key={w} value={w}>
                    {w.toLocaleString("en-US")} ly
                  </option>
                ))}
              </select>
            </MenuRow>
          </>
        )}
        <MenuRow label="Looking for" hint="Exobiology (first footfalls), bodies, stars, boxels whose gas giants hold much helium, or systems worth a sum">
          <select className="g3d-select g3d-row__val" value={lookFor} onChange={(e) => setLookFor(e.target.value as LookFor)} aria-label="Looking for">
            <option value="exobio">Exobio</option>
            <option value="bodies">Bodies</option>
            <option value="stars">Stars</option>
            <option value="helium">High helium</option>
            <option value="systems">Systems</option>
          </select>
        </MenuRow>
        {lookFor === "exobio" ? (
          <>
            <PickList
              label="Species"
              hint="Light only the boxels where this species can grow, ranked by how many of its bodies they should hold"
              value={species}
              options={speciesOptions}
              onChange={setSpecies}
              placeholder="Search, e.g. stratum or tussock"
            />
            {!species ? (
              <MenuRow label="At least" hint="Hide boxels worth less than this per jump">
                <select className="g3d-select g3d-row__val" value={minM} onChange={(e) => setMinM(Number(e.target.value))} aria-label="At least per jump">
                  {MIN_PER_JUMP.map((m) => (
                    <option key={m} value={m}>
                      {m ? `${m} M CR / jump` : "Any"}
                    </option>
                  ))}
                </select>
              </MenuRow>
            ) : null}
          </>
        ) : lookFor === "bodies" ? (
          <PickList
            label="Bodies"
            hint="Boxels whose unflown systems should hold this, by the systems Spansh holds whole in the same region and mass code"
            value={bodyKind}
            options={(targets?.bodies ?? []).map((b) => ({ value: b.key, label: b.label }))}
            onChange={setBodyKind}
            placeholder="Search, e.g. earth or water"
          />
        ) : lookFor === "stars" ? (
          <PickList
            label="Stars"
            hint="Boxels whose unflown systems should have this main star, by the systems Spansh holds whole in the same region and mass code"
            value={starType}
            options={starOptions(targets)}
            onChange={setStarType}
            placeholder="Search, e.g. neutron or wolf"
          />
        ) : lookFor === "helium" ? (
          <HeliumRows min={heliumMin} setMin={setHeliumMin} first={heliumFirst} setFirst={setHeliumFirst} />
        ) : null}
        {lookFor === "stars" ? (
          <MenuRow
            label="Visit"
            hint="Fly every system of a boxel, or only the names whose chance of the star is this much or more: the count and the jumps follow it. Boxels the star predictor does not know are counted whole."
          >
            <select
              className="g3d-select g3d-row__val"
              value={visitMode}
              onChange={(e) => setVisitMode(e.target.value === "likely" ? "likely" : "whole")}
              aria-label="Visit"
              data-testid="g3d-expedition-visit"
            >
              <option value="whole">Whole boxel</option>
              <option value="likely">Likely names</option>
            </select>
          </MenuRow>
        ) : null}
        {lookFor === "stars" && visitMode === "likely" ? (
          // Its own row (owner 2026-12-05: "% or more" wrapped onto two lines beside the select).
          <MenuRow label="Chance at least" hint="A name counts when the star predictor gives it this share of the star or more.">
            <label className="g3d-row__val tw:whitespace-nowrap">
              <DraftNumber
                min={1}
                max={100}
                value={visitPct}
                onCommit={setVisitPct}
                ariaLabel="Likely names: chance at least, percent"
                className="tw:w-[4em]"
              />{" "}
              %
            </label>
          </MenuRow>
        ) : lookFor !== "systems" ? null : (
          <PickList
            label="Worth"
            hint="Systems that should pay at least this to a first discoverer who scans and maps every body and samples its biology"
            value={String(worthM)}
            options={WORTH_M.map((m) => ({ value: String(m), label: `${m} M CR or more` }))}
            onChange={(v) => setWorthM(Number(v))}
          />
        )}
        <NameAndOpenRows name={name} setName={setName} open={open} setOpen={setOpenOnly} />
        <KnownOnlyRows known={knownOnly} setKnown={setKnownOnly} />
      </div>
      <div className="g3d-menu__section">
        {!from ? (
          <p className="dim g3d-panel__note">No position yet: fly a jump, or select a point and score from it.</p>
        ) : mode === "route" && !end ? (
          <p className="dim g3d-panel__note">Choose where the route goes: search a system, or pick one of the suggestions.</p>
        ) : busy ? (
          <p className="dim g3d-panel__note">Scoring the boxels…</p>
        ) : error ? (
          <p className="options-error">{error}</p>
        ) : field && !field.noSector ? (
          <p className="dim g3d-panel__note" data-testid="g3d-expedition-status">
            {field.helium
              ? heliumStatus(field, end?.name ?? null)
              : `${field.scored.toLocaleString("en-US")} boxels${namedWords(field)} scored${searchedWhere(field, end?.name ?? null)}${
                  field.galaxy ? ` (${(field.codes ?? []).join(" and ")} boxels), nearest first through the jumps` : ""
                }`}
            {field.skipped.length ? ` (${field.skipped.join(", ")} boxels left out: too many ${field.name ? "for one search" : "at this radius"})` : ""}
            {field.bubbleOut
              ? ` · ${field.bubbleOut.toLocaleString("en-US")} boxel${field.bubbleOut === 1 ? "" : "s"} in the Bubble left out (Frontier changes things there)`
              : ""}
            {lookupsQueued ? ` · looking up the first ones (${lookupsQueued} to go)` : ""} · jump range{" "}
            {Math.round(field.jumpRangeLy)} ly
          </p>
        ) : null}
        {field && !busy ? <SearchNotes field={field} /> : null}
        {field?.species ? (
          <p className="g3d-panel__note" data-testid="g3d-expedition-rule">
            {field.rule ? (
              <>
                Grows {field.rule.text}: {field.rule.boxelsPassing.toLocaleString("en-US")} of{" "}
                {field.rule.boxelsChecked.toLocaleString("en-US")} boxels here can meet it
                {field.rule.points.length ? ` · rings round the ${field.rule.points.length}${field.rule.truncated ? " nearest" : ""} it is measured from` : ""}
              </>
            ) : (
              "No position rule: every boxel can hold it, ranked by how often its genus and it are found there."
            )}
          </p>
        ) : null}
        <ol className={`g3d-exp-list ${EXP_LIST}`} data-testid="g3d-expedition-list">
          {rows.map((b) => (
            <li key={b.key} className="g3d-exp-row tw:grid tw:grid-cols-[minmax(0,1fr)_auto] tw:gap-[4px] tw:items-stretch">
              <button type="button" className={EXP_GO} onClick={() => onFocus(b)} title="Show it on the map">
                <strong className="tw:text-accent-bright tw:whitespace-nowrap tw:overflow-hidden tw:text-ellipsis">
                  {b.name ?? `${b.code} boxel`}
                </strong>
                <span className="tw:text-2xs tw:text-text-dim">
                  {whereOf(b)} · {boxelLine(b, isSpecies, label)}
                  {field?.galaxy ? ` · ${Math.round(unflownShare(b) * 100)} % unflown` : ""}
                  {spanshLine(b)}
                </span>
              </button>
              <button
                type="button"
                className="btn-top-toggle g3d-exp-row__plan tw:min-w-[28px]"
                aria-pressed={planKeys.includes(b.key)}
                onClick={() => toggle(b.key)}
                title={planKeys.includes(b.key) ? "Take it out of the plan" : "Add it to the plan"}
              >
                {planKeys.includes(b.key) ? "−" : "+"}
              </button>
            </li>
          ))}
        </ol>
        {field?.galaxy && !field.name && field.commonestCodes?.length && !field.commonestCodes.some((c) => field.codes?.includes(c)) && !busy ? (
          <p className="g3d-panel__note" data-testid="g3d-expedition-galaxy-note">
            These are commonest in {field.commonestCodes.join(" and ")} boxels, too many to list across the whole galaxy: score them with
            Sphere or To a system.
          </p>
        ) : field && !rows.length && !busy && !field.noSector && !(field.known && field.knownAsk === "asking") ? (
          <p className="dim g3d-panel__note">
            Nothing here meets that.
            {mode !== "galaxy" && !field.sector && (field.helium || field.name) ? " Type: Whole galaxy finds the nearest that does." : ""}
          </p>
        ) : null}
      </div>
      {wolfRayet && from ? <ExpeditionWolfRayets from={from} onFly={onFly} /> : null}
      {mode === "galaxy" && isTarget ? (
        <p className="dim tiny">
          {hudOff ? "Stopped: the HUD shows no hunt until you change the search." : "The HUD shows this hunt's first boxel from where you are."}{" "}
          <button type="button" className="btn-top-toggle" onClick={stopHunt} disabled={hudOff} data-testid="g3d-expedition-stop-hunt">
            Stop the HUD hunt
          </button>
        </p>
      ) : null}
      {plan?.stops.length ? (
        <div className="g3d-menu__section" data-testid="g3d-expedition-plan">
          <span className="g3d-menu__sub">
            Plan · {plan.stops.length} boxel{plan.stops.length === 1 ? "" : "s"} · {fmtLy(plan.totalLy)} · about {plan.totalJumps} jump
            {plan.totalJumps === 1 ? "" : "s"} to reach {plan.stops.length === 1 ? "it" : "them"}
          </span>
          <ol className={`g3d-exp-plan ${EXP_LIST} tw:[&_li]:text-xs`}>
            {plan.stops.map((s, i) => (
              <li key={s.key}>
                {i + 1}. {s.name ?? s.key}{" "}
                <span className="dim">
                  · {fmtLy(s.legLy)}, {s.legJumps} jump{s.legJumps === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="btn-top-toggle"
            onClick={() => {
              setPlanKeys([]);
              stopHunt();
            }}
          >
            Clear plan
          </button>
        </div>
      ) : null}
      <p className="g3d-exp-legend dim tw:flex tw:items-center tw:gap-[6px] tw:m-[6px_0_2px] tw:text-2xs" aria-hidden="true">
        <i className="g3d-exp-legend__bar tw:inline-block tw:w-[64px] tw:h-[7px] tw:[background:linear-gradient(90deg,rgb(92,69,158),rgb(255,199,56))]" /> lower → higher{" "}
        {field?.helium ? "helium" : `${isTarget ? (label ?? "matches") : isSpecies ? "bodies" : "credits"} per jump`} · size = systems
      </p>
      {field ? (
        <p className="dim tiny">
          {field.helium
            ? "Measured: read in gas giants there. Expected: from the temperature of its main stars, which goes with the helium."
            : `Tables ${field.builtAt} · averages over boxels like these, not a promise about one.`}
        </p>
      ) : null}
    </aside>
  );
}

const VISIT_KEY = "edexo.hunt.visit";

/** 1 to 100, whole percent; 10 for anything else. */
function clampPct(n: number): number {
  return Number.isFinite(n) ? Math.max(1, Math.min(100, Math.round(n))) : 10;
}

/** The hunt's Visit setting as last left on this PC: the whole boxel and 10 % by default. */
function readVisit(): { mode: "whole" | "likely"; pct: number } {
  try {
    const j = JSON.parse(localStorage.getItem(VISIT_KEY) ?? "null") as { mode?: string; pct?: number } | null;
    return { mode: j?.mode === "likely" ? "likely" : "whole", pct: clampPct(j?.pct ?? 10) };
  } catch {
    return { mode: "whole", pct: 10 };
  }
}

function saveVisit(mode: "whole" | "likely", pct: number): void {
  try {
    localStorage.setItem(VISIT_KEY, JSON.stringify({ mode, pct }));
  } catch {
    /* storage full or off: the setting lasts this session */
  }
}
