/**
 * Where to pick up the short raw materials (owner 2026-12-13: the shopping list needs "a nearby system/body where you
 * can get the required materials"): for each, landable bodies near the ship whose surface carries the element, the
 * nearest rich ones first (/api/engineering/material-bodies, Spansh). Asked on a press, one element after another.
 * Each answer remembers where the ship was: after a jump "Look again" asks again (review 2026-12-13: it skipped every
 * element already found, so it never did).
 */
import { useState } from "react";
import { CopySystemButton } from "../CopySystemButton";
import { fmtLy, nameOf, type EngData } from "./engData";

interface Body {
  system: string;
  body: string;
  share: number;
  distanceLy: number;
  distanceLs: number | null;
}

interface Found {
  bodies: Body[];
  bestShare: number | null;
  error?: string;
  /** Where the ship was when it was asked (posKey). */
  at?: string;
}

export type Pos = { x: number; y: number; z: number } | null;
/** The ship's place to the light year: a jump changes it, drifting in supercruise does not. */
export const posKey = (p: Pos): string => (p ? `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)}` : "");

/** Which elements a press asks for: those never asked, failed or asked from elsewhere; all of them when none is. */
export function toAsk(syms: readonly string[], found: Record<string, Found>, at: string): string[] {
  const stale = syms.filter((s) => !found[s] || found[s]!.error || found[s]!.at !== at);
  return stale.length ? stale : [...syms];
}

const fmtLs = (ls: number | null) => (ls == null ? "" : ls < 1000 ? `${Math.round(ls)} ls` : `${(ls / 1000).toFixed(ls < 10_000 ? 1 : 0)}k ls`);

/** The body's own part of its name ("A 2 a" of "Wregoe AB-C d1 A 2 a"); the whole name when it does not start with the system's. */
export const bodyPart = (system: string, body: string): string => (body.toLowerCase().startsWith(`${system.toLowerCase()} `) ? body.slice(system.length + 1) : body);

export function MaterialBodies({ data, syms, pos }: { data: EngData; syms: string[]; pos: Pos }) {
  const [found, setFound] = useState<Record<string, Found>>({});
  const [busy, setBusy] = useState<{ i: number; n: number } | null>(null);
  if (!syms.length) return null;
  const at = posKey(pos);
  const look = async () => {
    const ask = toAsk(syms, found, at);
    for (const [i, sym] of ask.entries()) {
      setBusy({ i: i + 1, n: ask.length });
      try {
        const r = await fetch(`/api/engineering/material-bodies?${new URLSearchParams({ name: nameOf(data, sym) })}`);
        const j = (await r.json()) as Found & { error?: string };
        const f: Found = r.ok ? { bodies: j.bodies ?? [], bestShare: j.bestShare ?? null, error: j.error, at } : { bodies: [], bestShare: null, error: j.error ?? `Failed (${r.status})`, at };
        setFound((was) => ({ ...was, [sym]: f }));
      } catch (e) {
        setFound((was) => ({ ...was, [sym]: { bodies: [], bestShare: null, error: e instanceof Error ? e.message : String(e), at } }));
      }
    }
    setBusy(null);
  };
  const any = Object.keys(found).length > 0;
  const moved = syms.some((s) => found[s] && found[s]!.at !== at);
  return (
    <section className="eng-matbodies">
      <div className="eng-nearest__head">
        <h4 className="eng-h4">Raw materials: bodies near you</h4>
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy != null} onClick={() => void look()}>
          {busy != null ? `Looking… ${busy.i} / ${busy.n}` : any ? (moved ? "Look again from here" : "Look again") : `Find nearby bodies (${syms.length})`}
        </button>
      </div>
      {moved && busy == null ? <p className="tiny eng-shipexport__err">You have jumped since: these are from where you were.</p> : null}
      <p className="dim tiny">
        Landable bodies whose surface carries the element, from Spansh: the nearest of the rich ones (at least three quarters of the best
        share among the 40 nearest), and the nearest of all when it is poorer. Pick it up from outcrops with the SRV or on foot.
      </p>
      {any ? (
        <table className="eng-engs eng-matbodies__table">
          <tbody>
            {syms.map((sym) => {
              const f = found[sym];
              if (!f) return null;
              if (f.error || !f.bodies.length)
                return (
                  <tr key={sym}>
                    <td>{nameOf(data, sym)}</td>
                    <td className="dim tiny" colSpan={4}>
                      {f.error ?? "No landable body with it among the nearest Spansh knows."}
                    </td>
                  </tr>
                );
              return f.bodies.map((b, i) => (
                <tr key={`${sym}|${b.system}|${b.body}`}>
                  <td>{i === 0 ? nameOf(data, sym) : ""}</td>
                  <td>
                    {b.system} <span className="dim">{bodyPart(b.system, b.body)}</span> <CopySystemButton system={b.system} />
                  </td>
                  <td className="eng-num" title={f.bestShare ? `Best among the nearest: ${f.bestShare.toFixed(2)} %` : undefined}>
                    {b.share.toFixed(b.share < 10 ? 2 : 1)} %
                  </td>
                  <td className="eng-num dim">{fmtLs(b.distanceLs)}</td>
                  <td className="eng-num">{fmtLy(b.distanceLy)}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
