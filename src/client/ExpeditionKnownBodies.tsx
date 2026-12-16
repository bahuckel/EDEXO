/**
 * The Expedition drawer's "Known bodies, first footfall open" (plan-galaxy-search-11122026, built 2026-12-13): bodies
 * somebody scanned that nobody has walked on yet, near the ship, from EDEXO-API's galaxy search, valued by the app's
 * own species predictor and ranked per jump (`/api/expedition/known-bodies`). Each row says who answered and how old
 * its flag is; bodies no Scan carried the flag for are marked "unknown", never "open".
 */
import { useEffect, useMemo, useState } from "react";
import type { KnownBodiesDTO, KnownBodyDTO, KnownSystemDTO } from "@shared/dto/expedition";
import { fmtLy } from "@shared/format";
import { MenuRow } from "./galaxy3d/G3dMenu";
import { CopySystemButton } from "./CopySystemButton";
import { crShort } from "./expeditionFocus";
import { knownGenera, rerankKnownSystems } from "@shared/knownBodiesRank";
import { genusNameOfSpecies } from "@shared/codexGenusNames";

type Xyz = { x: number; y: number; z: number };

export const KNOWN_RADII = [250, 500, 1000, 2000, 5000];
const MIN_PER_JUMP = [0, 5, 10, 25, 50, 100];
const LIST_ROWS = 15;
const BODIES_SHOWN = 3;
/** A body's row: name, worth, marks, genera in fixed columns so the rows line up (knownBodyCells). */
const KB_ROW = "tw:grid tw:grid-cols-[4.2em_5.4em_1.3em_minmax(0,1fr)] tw:gap-[4px] tw:text-2xs tw:text-text-dim tw:min-w-0";
const EXP_LIST = "tw:list-none tw:m-[4px_0_0] tw:p-0 tw:grid tw:gap-[3px]";
const EXP_GO =
  "g3d-exp-row__go tw:grid tw:gap-[1px] tw:text-left tw:p-[4px_6px] tw:[background:var(--accent-a06)] tw:[border:1px_solid_var(--accent-a15)] tw:text-text tw:[font:inherit] tw:cursor-pointer tw:min-w-0 tw:[&:hover]:[border-color:var(--accent)] tw:[&:hover]:[background:var(--accent-a15)] tw:[&:focus-visible]:[border-color:var(--accent)] tw:[&:focus-visible]:[background:var(--accent-a15)]";

/** "walked on: no, as of 2026-11-03", or "walked on: unknown" with the two payouts it may be. */
export function footfallWords(b: Pick<KnownBodyDTO, "footfall" | "footfallAt" | "baseCr">): string {
  if (b.footfall === "open") return `walked on: no${b.footfallAt ? `, as of ${b.footfallAt.slice(0, 10)}` : ""}`;
  return `walked on: unknown (no scan said) · ${crShort(b.baseCr)} or ${crShort(b.baseCr * 5)} CR`;
}

/** One body's line: its short name, worth, flag, likeliest species. */
export function knownBodyLine(sys: Pick<KnownSystemDTO, "name">, b: KnownBodyDTO): string {
  const short = b.name.startsWith(`${sys.name} `) ? b.name.slice(sys.name.length + 1) : b.name;
  const worth = b.footfall === "open" ? `${crShort(b.valueCr)} CR first footfall` : `≈${crShort(b.valueCr)} CR`;
  const species = b.species.length ? ` · ${b.species.slice(0, 2).map((s) => (s.chancePct != null ? `${s.name} ${s.chancePct} %` : s.name)).join(", ")}` : "";
  return `${short} · ${worth} · ${footfallWords(b)}${species}${b.loggedByOthers ? " · others logged species here" : ""}`;
}

/**
 * A body's row as the list shows it (owner 2026-12-13: "very text heavy"): its short name, its worth, the marks
 * (`?` no scan said whether anyone walked on it, `!` others logged species there) and its likeliest genera, the
 * chance only when below 90 % (above it reads as "there"). The whole sentence (knownBodyLine) is its tooltip.
 */
export function knownBodyCells(sys: Pick<KnownSystemDTO, "name">, b: KnownBodyDTO): { name: string; worth: string; marks: string; genera: string; title: string } {
  const name = b.name.startsWith(`${sys.name} `) ? b.name.slice(sys.name.length + 1) : b.name;
  const seen = new Set<string>();
  const genera: string[] = [];
  for (const sp of b.species) {
    const g = genusNameOfSpecies(sp.name) ?? sp.name;
    if (seen.has(g)) continue;
    seen.add(g);
    genera.push(sp.chancePct != null && sp.chancePct < 90 ? `${g} ${sp.chancePct} %` : g);
  }
  return {
    name,
    worth: `${b.footfall === "open" ? "" : "≈"}${crShort(b.valueCr)}`,
    marks: `${b.footfall === "unknown" ? "?" : ""}${b.loggedByOthers ? "!" : ""}`,
    genera: genera.slice(0, 2).join(" · "),
    title: knownBodyLine(sys, b),
  };
}

/** The footer, short: who answered, the file's date, how far the nearest bodies reach (the long words: its tooltip). */
export function knownSourceShort(d: Pick<KnownBodiesDTO, "asOf" | "bodiesAsked" | "more" | "systems" | "narrowedToLy">): string {
  const far = d.systems.reduce((m, s) => Math.max(m, s.distanceLy), 0);
  const n = `${d.bodiesAsked.toLocaleString("en-US")} ${d.bodiesAsked === 1 ? "body" : "bodies"}`;
  return [
    `EDEXO-API${d.asOf ? ` · file ${d.asOf.slice(0, 10)}` : ""}`,
    d.more && far ? `nearest ${n}, to ${fmtLy(far)}` : n,
    ...(d.narrowedToLy ? [`only to ${fmtLy(d.narrowedToLy)}: the wider search did not answer`] : []),
  ].join(" · ");
}

/** The answer's footer: who answered, how fresh, what was asked. */
export function knownSourceLine(
  d: Pick<KnownBodiesDTO, "asOf" | "bodiesAsked" | "more" | "unknownShare" | "unknown" | "missing" | "walkedByYou" | "narrowedToLy">,
): string {
  const parts = [
    `Answered by EDEXO-API${d.asOf ? ` (galaxy file as of ${d.asOf.slice(0, 10)})` : ""}`,
    `${d.bodiesAsked.toLocaleString("en-US")} ${d.bodiesAsked === 1 ? "body" : "bodies"}${d.more ? ", the nearest" : ""}`,
  ];
  if (d.unknown === "include") parts.push(`unknown ones ranked as ${Math.round(d.unknownShare * 100)} % still open (measured on EDDN)`);
  if (d.missing) parts.push(`${d.missing} system${d.missing === 1 ? "" : "s"} without bodies left out`);
  if (d.walkedByYou) parts.push(`${d.walkedByYou} ${d.walkedByYou === 1 ? "body" : "bodies"} you already walked on left out`);
  if (d.narrowedToLy)
    parts.push(`searched only to ${fmtLy(d.narrowedToLy)}: the wider search did not answer (ask again to try it)`);
  return parts.join(" · ");
}

export function ExpeditionKnownBodies({ from, onFly }: { from: Xyz | null; onFly?: (p: Xyz) => void }) {
  const [radius, setRadius] = useState(1000);
  const [unknown, setUnknown] = useState<"include" | "exclude">("include");
  const [minM, setMinM] = useState(0);
  const [genus, setGenus] = useState("");
  // The HUD's Hunt line stopped (button): this list's asks no longer set it again until the search changes.
  const [hudOff, setHudOff] = useState(false);
  const [data, setData] = useState<KnownBodiesDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fromKey = from ? `${Math.round(from.x)},${Math.round(from.y)},${Math.round(from.z)}` : "";

  useEffect(() => {
    if (!from) return;
    const ac = new AbortController();
    setBusy(true);
    setError(null);
    const q = new URLSearchParams({ x: String(from.x), y: String(from.y), z: String(from.z), radius: String(radius), unknown });
    // The server keeps an answer ten minutes, so a change of genus only tells the HUD which one to follow.
    if (genus) q.set("genus", genus);
    if (hudOff) q.set("hud", "0");
    void fetch(`/api/expedition/known-bodies?${q}`, { signal: ac.signal })
      .then(async (r) => {
        const j = (await r.json()) as KnownBodiesDTO & { error?: string };
        if (!r.ok) throw new Error(j.error ?? r.statusText);
        setData(j);
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!ac.signal.aborted) setBusy(false);
      });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromKey, radius, unknown, genus, hudOff]);

  // A changed search hands the HUD this list again (a jump does not: stopped stays stopped, as the boxel hunt).
  useEffect(() => setHudOff(false), [radius, unknown, genus]);
  const genera = useMemo(() => knownGenera(data?.systems ?? []), [data]);
  const rows = useMemo(
    () => rerankKnownSystems(data?.systems ?? [], { genus: genus || null }).filter((s) => s.valuePerJump >= minM * 1e6).slice(0, LIST_ROWS),
    [data, minM, genus],
  );
  const stopHud = () => {
    setHudOff(true);
    void fetch("/api/expedition/hunt/stop", { method: "POST" }).catch(() => undefined);
  };

  return (
    <>
      <div className="g3d-menu__section" data-testid="g3d-expedition-known">
        <span className="g3d-menu__sub" title="Bodies somebody has scanned that nobody has walked on yet, from EDEXO-API's galaxy search, valued by EDEXO's own species predictor. Systems nobody has visited at all: the boxel hunt (Sphere, To a system, Whole galaxy).">
          Known bodies, first footfall open · EDEXO-API
        </span>
        <MenuRow label="Radius" hint="How far out to look for known bodies (EDEXO-API searches up to 5,000 ly)">
          <select className="g3d-select g3d-row__val" value={radius} onChange={(e) => setRadius(Number(e.target.value))} aria-label="Radius">
            {KNOWN_RADII.map((r) => (
              <option key={r} value={r}>
                {r.toLocaleString("en-US")} ly
              </option>
            ))}
          </select>
        </MenuRow>
        <MenuRow
          label="Unknown"
          hint="Bodies no scan ever said anything about walking on (scanned before the game reported it, or by a tool that drops it): shown and marked, or left out"
        >
          <select
            className="g3d-select g3d-row__val"
            value={unknown}
            onChange={(e) => setUnknown(e.target.value === "exclude" ? "exclude" : "include")}
            aria-label="Unknown"
            data-testid="g3d-expedition-known-unknown"
          >
            <option value="include">Show, marked</option>
            <option value="exclude">Leave out</option>
          </select>
        </MenuRow>
        <MenuRow label="Genus" hint="Only bodies where EDEXO's predictor shows a species of this genus; their systems ranked by those bodies alone">
          <select
            className="g3d-select g3d-row__val"
            value={genus}
            onChange={(e) => setGenus(e.target.value)}
            aria-label="Genus"
            data-testid="g3d-expedition-known-genus"
          >
            <option value="">Any</option>
            {(genus && !genera.includes(genus) ? [genus, ...genera] : genera).map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </MenuRow>
        <MenuRow label="At least" hint="Hide systems worth less than this per jump">
          <select className="g3d-select g3d-row__val" value={minM} onChange={(e) => setMinM(Number(e.target.value))} aria-label="At least per jump">
            {MIN_PER_JUMP.map((m) => (
              <option key={m} value={m}>
                {m ? `${m} M CR / jump` : "Any"}
              </option>
            ))}
          </select>
        </MenuRow>
      </div>
      <div className="g3d-menu__section">
        {!from ? (
          <p className="dim g3d-panel__note">No position yet: fly a jump, or select a point and search from it.</p>
        ) : busy ? (
          <p className="dim g3d-panel__note">Asking EDEXO-API for known bodies nobody has walked on…</p>
        ) : error ? (
          <p className="options-error" data-testid="g3d-expedition-known-error">
            {error}
          </p>
        ) : data ? (
          <p className="dim g3d-panel__note" data-testid="g3d-expedition-known-status" title="Ranked by first-footfall credits per jump at your jump range">
            {data.systems.length.toLocaleString("en-US")} system{data.systems.length === 1 ? "" : "s"} within {data.radiusLy.toLocaleString("en-US")} ly · jump
            range {Math.round(data.jumpRangeLy)} ly
          </p>
        ) : null}
        <ol className={`g3d-exp-list ${EXP_LIST}`} data-testid="g3d-expedition-known-list">
          {rows.map((s) => (
            <li key={s.id64} className="g3d-exp-row tw:grid tw:grid-cols-[minmax(0,1fr)_auto] tw:gap-[4px] tw:items-start">
              <button type="button" className={EXP_GO} onClick={() => onFly?.({ x: s.x, y: s.y, z: s.z })} title="Show it on the map">
                <span className="tw:flex tw:items-baseline tw:gap-[6px] tw:min-w-0">
                  <strong className="tw:text-accent-bright tw:whitespace-nowrap tw:overflow-hidden tw:text-ellipsis tw:min-w-0 tw:flex-1">{s.name}</strong>
                  <span className="tw:whitespace-nowrap tw:text-accent-bright" title="First-footfall credits per jump">
                    {crShort(s.valuePerJump)}/jump
                  </span>
                </span>
                <span className="tw:text-2xs tw:text-text-dim">
                  {fmtLy(s.distanceLy)} · {s.jumps} jump{s.jumps === 1 ? "" : "s"}
                </span>
                {s.bodies.slice(0, BODIES_SHOWN).map((b) => {
                  const c = knownBodyCells(s, b);
                  return (
                    <span key={b.bodyId} className={KB_ROW} title={c.title} data-testid="g3d-expedition-known-body">
                      <span className="tw:whitespace-nowrap tw:overflow-hidden tw:text-ellipsis">{c.name}</span>
                      <span className="tw:whitespace-nowrap tw:text-right tw:text-text">{c.worth}</span>
                      <span className="tw:text-accent tw:font-bold">{c.marks}</span>
                      <span className="tw:whitespace-nowrap tw:overflow-hidden tw:text-ellipsis">{c.genera}</span>
                    </span>
                  );
                })}
                {s.bodies.length > BODIES_SHOWN ? <span className="tw:text-2xs tw:text-text-dim">+{s.bodies.length - BODIES_SHOWN} more</span> : null}
              </button>
              <CopySystemButton system={s.name} />
            </li>
          ))}
        </ol>
        {data && !rows.length && !busy ? <p className="dim g3d-panel__note">Nothing here meets that.</p> : null}
        {data && rows.length ? (
          <p className="dim tiny" data-testid="g3d-expedition-known-legend">
            <b className="tw:text-accent">?</b> no scan said whether anyone walked on it · <b className="tw:text-accent">!</b> others logged species
            there. Hover a body for the details.
          </p>
        ) : null}
        {data && rows.length ? (
          <p className="dim tiny">
            {hudOff ? "Stopped: the HUD shows no hunt until you change the search." : "The HUD shows this list's best body from where you are."}{" "}
            <button type="button" className="btn-top-toggle" onClick={stopHud} disabled={hudOff} data-testid="g3d-expedition-known-stop-hunt">
              Stop the HUD hunt
            </button>
          </p>
        ) : null}
      </div>
      {data ? (
        <p className="dim tiny" data-testid="g3d-expedition-known-source" title={`${knownSourceLine(data)}. Somebody may have walked on a body since its flag was reported.`}>
          {knownSourceShort(data)}
        </p>
      ) : null}
    </>
  );
}
