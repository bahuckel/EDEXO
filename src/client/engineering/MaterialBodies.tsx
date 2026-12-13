/**
 * Where to pick up the short raw materials (owner 2026-12-13: the shopping list needs "a nearby system/body where you
 * can get the required materials"): for each, landable bodies near the ship whose surface carries the element, the
 * nearest rich ones first (/api/engineering/material-bodies, Spansh). Asked on a press, one element after another.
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
}

const fmtLs = (ls: number | null) => (ls == null ? "" : ls < 1000 ? `${Math.round(ls)} ls` : `${(ls / 1000).toFixed(ls < 10_000 ? 1 : 0)}k ls`);

/** The body's own part of its name ("A 2 a" of "Wregoe AB-C d1 A 2 a"); the whole name when it does not start with the system's. */
export const bodyPart = (system: string, body: string): string => (body.toLowerCase().startsWith(`${system.toLowerCase()} `) ? body.slice(system.length + 1) : body);

export function MaterialBodies({ data, syms }: { data: EngData; syms: string[] }) {
  const [found, setFound] = useState<Record<string, Found>>({});
  const [busy, setBusy] = useState<number | null>(null);
  if (!syms.length) return null;
  const look = async () => {
    for (const [i, sym] of syms.entries()) {
      setBusy(i + 1);
      if (found[sym] && !found[sym].error) continue;
      try {
        const r = await fetch(`/api/engineering/material-bodies?${new URLSearchParams({ name: nameOf(data, sym) })}`);
        const j = (await r.json()) as Found & { error?: string };
        const f: Found = r.ok ? { bodies: j.bodies ?? [], bestShare: j.bestShare ?? null, error: j.error } : { bodies: [], bestShare: null, error: j.error ?? `Failed (${r.status})` };
        setFound((was) => ({ ...was, [sym]: f }));
      } catch (e) {
        setFound((was) => ({ ...was, [sym]: { bodies: [], bestShare: null, error: e instanceof Error ? e.message : String(e) } }));
      }
    }
    setBusy(null);
  };
  const any = Object.keys(found).length > 0;
  return (
    <section className="eng-matbodies">
      <div className="eng-nearest__head">
        <h4 className="eng-h4">Raw materials: bodies near you</h4>
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy != null} onClick={() => void look()}>
          {busy != null ? `Looking… ${busy} / ${syms.length}` : any ? "Look again" : `Find nearby bodies (${syms.length})`}
        </button>
      </div>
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
