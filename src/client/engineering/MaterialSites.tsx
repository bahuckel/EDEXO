/**
 * Known places for the short materials (owner 2026-12-13: "a nearby system/body where you can get the required
 * materials"): the nearest fixed farm site per material (/api/engineering/material-sites, data/engineering/
 * material-sites.json), and for the manufactured materials High Grade Emissions give (grade 5, two of grade 4) the
 * condition that gives them
 * (docs/research-13122026/material-sites.md "Rules").
 */
import { useEffect, useState } from "react";
import { CopySystemButton } from "../CopySystemButton";
import { fmtLy } from "./engData";
import { posKey, type Pos } from "./MaterialBodies";

export interface NearSite {
  site: string;
  type: string;
  system: string;
  body: string | null;
  distanceLy: number;
  how: string;
  unconfirmed: boolean;
}

/** Manufactured materials of High Grade Emissions: which ones give it (by the controlling faction's allegiance and state). */
export const HGE: Record<string, string> = {
  fedcorecomposites: "High Grade Emissions in Federation systems",
  fedproprietarycomposites: "High Grade Emissions in Federation systems in Election",
  imperialshielding: "High Grade Emissions in Empire systems",
  improvisedcomponents: "High Grade Emissions in systems in Civil Unrest",
  militarygradealloys: "High Grade Emissions in systems at War or Civil War",
  militarysupercapacitors: "High Grade Emissions in Independent or Alliance systems at War or Civil War",
  protoheatradiators: "High Grade Emissions in Independent or Alliance systems in Boom",
  protolightalloys: "High Grade Emissions in Independent or Alliance systems in Boom",
  protoradiolicalloys: "High Grade Emissions in Independent or Alliance systems in Boom",
  pharmaceuticalisolators: "High Grade Emissions in systems in Outbreak (over a million people)",
  biotechconductors: "missions or a trade (never in High Grade Emissions)",
  exquisitefocuscrystals: "missions or a trade (never in High Grade Emissions)",
};

/** "Jameson Crash Site (CMDR John Jameson's crashed Cobra Mk III)" → "Jameson Crash Site". */
export const shortSite = (name: string): string => name.replace(/\s*\(.*\)\s*$/, "").trim() || name;

/**
 * The nearest known sites for each symbol, from the ship (local data: asked once per set of symbols, and again after a
 * jump: `pos`, the position the tab has; Fable review 2026-12-15 G4).
 */
export function useMaterialSites(syms: string[], pos: Pos = null): Record<string, NearSite[]> {
  const key = [...syms].sort().join(",");
  const at = posKey(pos);
  const [sites, setSites] = useState<Record<string, NearSite[]>>({});
  useEffect(() => {
    if (!key) {
      setSites({});
      return;
    }
    let alive = true;
    fetch(`/api/engineering/material-sites?${new URLSearchParams({ syms: key })}`)
      .then(async (r) => (r.ok ? ((await r.json()) as { sites?: Record<string, NearSite[]> }).sites ?? {} : {}))
      .then((s) => alive && setSites(s))
      .catch(() => alive && setSites({}));
    return () => {
      alive = false;
    };
  }, [key, at]);
  return sites;
}

export function SiteHint({ sym, sites }: { sym: string; sites: NearSite[] | undefined }) {
  const hge = HGE[sym];
  const s = sites?.[0];
  if (!hge && !s) return null;
  return (
    <span className="eng-sitehint">
      {hge ? (
        <span className="eng-sitehint__line">
          <b className="eng-where__k">Find:</b> {hge}
        </span>
      ) : null}
      {s ? (
        <span className="eng-sitehint__line" title={`${s.site} (${s.type}). ${s.how}`}>
          <b className="eng-where__k">Farm:</b> {shortSite(s.site)}, {s.system}
          {s.body ? ` ${s.body}` : ""} <CopySystemButton system={s.system} /> {fmtLy(s.distanceLy)}
          {s.unconfirmed ? (
            <span className="eng-badge is-mid" title="Only one weak or possibly outdated source names it here">
              unconfirmed
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
