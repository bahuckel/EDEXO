/**
 * Expedition, a Wolf-Rayet hunt: the nearest sectors with Wolf-Rayets the predictor names and Spansh does not have
 * (server/wolfRayetList.ts), and how the ones he checked turned out. The game tells a star's class as soon as its
 * system is targeted or a route is plotted to it, so the list asks again while it is open, ticks them off, and says
 * whether EDSM or Spansh have them (server/systemLogged.ts).
 */
import { useEffect, useState } from "react";
import { fmtLyFull } from "@shared/format";
import type { WolfRayetListDTO } from "@shared/dto/wolfRayets";
import { loggedPending, loggedWords, someoneLogged } from "@shared/systemLoggedWords";
import { CopySystemButton } from "./CopySystemButton";
import { jsonOrNull } from "./http";
import type { Xyz } from "./ExpeditionDrawer";

/** Listed from this chance up: a look on the game's map costs seconds, no flight is needed. */
const MIN_SHARE = 0.25;
/** From here the chance is not worth a word. */
const SURE = 0.95;
const EVERY_MS = 15_000;
/** While EDSM or Spansh have not answered yet. */
const SOON_MS = 2_000;
const CHECKED_SHOWN = 6;

export function ExpeditionWolfRayets({ from, onFly }: { from: Xyz; onFly?: (p: Xyz) => void }) {
  const [list, setList] = useState<WolfRayetListDTO | null>(null);
  const { x, y, z } = from;
  useEffect(() => {
    const ac = new AbortController();
    let t = 0;
    const read = async () => {
      let next = EVERY_MS;
      if (!document.hidden) {
        const j = await fetch(`/api/galaxy/wolf-rayets?x=${x}&y=${y}&z=${z}&min=${MIN_SHARE}&limit=8`, { signal: ac.signal })
          .then(jsonOrNull<WolfRayetListDTO & { ok: boolean }>)
          .catch(() => null);
        if (ac.signal.aborted) return;
        if (j) setList(j.ok ? j : null);
        if (j?.ok && j.sectors.some((g) => g.systems.some((s) => loggedPending(s.logged)))) next = SOON_MS;
      }
      t = window.setTimeout(() => void read(), next);
    };
    void read();
    return () => {
      ac.abort();
      window.clearTimeout(t);
    };
  }, [x, y, z]);
  if (!list?.sectors.length) return null;
  const fly = ([px, py, pz]: readonly [number, number, number]) => onFly?.({ x: px, y: py, z: pz });
  const right = list.checked.filter((c) => c.right).length;
  return (
    <div className="g3d-menu__section" data-testid="g3d-expedition-wolf-rayets">
      <span
        className="g3d-menu__sub"
        title={`Systems Spansh and EDAstro do not have in the sectors' h boxels (one per sector, "Sector AA-A h"). A few may be on EDSM all the same: EDEXO asks once you plot to one. The game rolls each system's place and star from its address: of the stars called a Wolf-Rayet this way, more than 99 in 100 are one. Where the list gives a lower chance, the sector is nearly explored and the number may be one the game left out.`}
      >
        Predicted first-discovery Wolf-Rayets · {list.total.toLocaleString("en-US")} in the galaxy, nearest sectors
      </span>
      <p className="g3d-panel__note">
        Check one from where you are: paste its name into the game&apos;s galaxy map and plot to it. The game then names the star, and this
        list ticks it off and asks EDSM and Spansh whether someone has logged it. A name the map can&apos;t find is a number the game left out.
      </p>
      {list.checked.length ? (
        <p className="g3d-panel__note" data-testid="wolf-rayets-checked">
          <b>
            {right} of {list.checked.length} you checked
          </b>{" "}
          {right === 1 ? "was a Wolf-Rayet" : "were Wolf-Rayets"}:{" "}
          {list.checked.slice(0, CHECKED_SHOWN).map((c, i) => (
            <span key={c.name}>
              {i ? ", " : ""}
              {c.name} {c.right ? "✓" : "✗"} {c.starClass}
              {someoneLogged(c.logged) ? " (already logged)" : ""}
            </span>
          ))}
          {list.checked.length > CHECKED_SHOWN ? ` and ${list.checked.length - CHECKED_SHOWN} more` : ""}
        </p>
      ) : null}
      <ol className="wr-list">
        {list.sectors.map((g) => (
          <li key={g.sector}>
            <button
              type="button"
              className="wr-list__sector"
              title="Show the first one on the map"
              disabled={!onFly}
              onClick={() => fly(g.systems[0]!.pos)}
            >
              {g.sector} AA-A h
            </button>{" "}
            {g.count ? <span className="dim">· {g.count} not on Spansh</span> : null}
            <ul>
              {g.systems.map((s) => (
                <li key={s.address} className={s.seen ? (someoneLogged(s.logged) ? "wr-list__taken" : "wr-list__seen") : undefined}>
                  {s.name} <CopySystemButton system={s.name} />{" "}
                  <span className="dim">
                    · {fmtLyFull(s.distanceLy).replaceAll(" ", "\u00a0")}
                    {s.seen ? ` · ✓ the game says ${s.seen}${s.logged ? `, ${loggedWords(s.logged)}` : ""}` : s.share < SURE ? ` · ${Math.round(s.share * 100)} %` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
