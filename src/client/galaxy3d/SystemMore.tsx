/**
 * What the side panel says of every picked system, whatever kind of pick it is and not just of its biology: how far it
 * is, your visit, your bookmark, what it holds, what others marked there.
 */
import type { SystemContentsDTO } from "@shared/dto/routeSystem";
import type { SystemKind } from "@shared/types";
import { fmtLyAway } from "@shared/format";
import { jumpsForLy } from "@shared/jumpRange";
import { starTypeLabel } from "@shared/starTypeNames";
import { dist } from "./mapConstants";
import type { PickedSystem } from "./pickedSystem";
import { useSystemAbout, useSystemValues } from "./systemFacts";

const KIND: Record<SystemKind, string | null> = {
  bubble: "populated",
  colony: "a player colony",
  colonising: "being colonised",
  facility: "nobody lives here, but something runs here",
  empty: null,
};

const POIS_SHOWN = 3;
/** The rare worlds come first, then by how many there are. */
const RARE = ["Earthlike body", "Ammonia world", "Water world"];
const PLANET_WORDS: Record<string, string> = {
  "Earthlike body": "Earth-like world",
  "High metal content body": "high metal content",
  "Metal rich body": "metal-rich",
  "Rocky body": "rocky",
  "Rocky ice body": "rocky ice",
  "Icy body": "icy",
};
const planetWords = (t: string) => PLANET_WORDS[t] ?? t.replace(/^Sudarsky class/i, "class");
const n = (v: number) => v.toLocaleString("en-US");

/** "14 landable (3 with an atmosphere) · 2 terraformable …": what its bodies are besides their class. */
export function featureLine(c: SystemContentsDTO): string {
  return [
    c.landable ? `${n(c.landable)} landable${c.landableAtmosphere ? ` (${n(c.landableAtmosphere)} with an atmosphere)` : ""}` : null,
    c.terraformable ? `${n(c.terraformable)} terraformable` : null,
    c.ringed ? `${n(c.ringed)} with rings` : null,
    c.volcanic ? `${n(c.volcanic)} with volcanism` : null,
    c.clusters ? "asteroid belts" : null,
    c.farthestLs > 0 ? `farthest body ${n(c.farthestLs)} ls out` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Contents({ c }: { c: SystemContentsDTO }) {
  const rank = (t: string) => (RARE.includes(t) ? RARE.indexOf(t) : RARE.length);
  const planets = [...c.planets].sort((a, b) => rank(a.type) - rank(b.type) || b.n - a.n);
  const features = featureLine(c);
  return (
    <>
      <ul className="g3d-contents" aria-label="What the system holds">
        {c.stars.map((s) => (
          <li key={s.type} className="g3d-contents__star">
            {starTypeLabel(s.type)}
            {s.n > 1 ? <b> ×{s.n}</b> : null}
          </li>
        ))}
        {planets.map((p) => (
          <li key={p.type} className={RARE.includes(p.type) ? "g3d-contents__rare" : undefined}>
            <b>{p.n}</b> {planetWords(p.type)}
          </li>
        ))}
      </ul>
      {features ? <p className="g3d-panel__meta">{features}</p> : null}
    </>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function SystemMore({ system, ship }: { system: PickedSystem; ship: { x: number; y: number; z: number } | null }) {
  const about = useSystemAbout(system);
  const a = about && typeof about === "object" ? about : null;
  const values = useSystemValues(a?.addr ?? system.addr, system.name);
  const contents = values && typeof values === "object" ? values.contents : undefined;
  const ly = ship ? dist(ship, system) : null;
  const jumps = ly != null && ly >= 1 && a?.jumpLy ? jumpsForLy(ly, a.jumpLy) : null;
  const yours = a
    ? [
        a.visitedAt ? `you were here on ${day(a.visitedAt)}` : a.visited ? "you were here" : null,
        a.firstDiscovered ? "you discovered it" : null,
        a.kind ? KIND[a.kind] : null,
      ].filter(Boolean)
    : [];
  return (
    <section className="g3d-more" aria-label="About the system">
      {ly != null ? (
        <p className="g3d-panel__meta">
          {ly < 1 ? "Your ship is here" : `${fmtLyAway(ly)} from your ship`}
          {jumps ? <span title={`At your full range as flown, ${a!.jumpLy!.toFixed(1)} ly`}>{`, about ${n(jumps)} jump${jumps === 1 ? "" : "s"}`}</span> : null}
        </p>
      ) : null}
      {yours.length ? <p className="g3d-panel__meta g3d-more__yours">{yours.join(" · ")}</p> : null}
      {a?.bookmarks.map((b, i) => (
        <p key={i} className="g3d-more__note">
          ★ {[b.body, ...b.tags].filter(Boolean).join(" · ") || "Bookmarked"}
          {b.note ? <span>{b.note}</span> : null}
        </p>
      ))}
      {contents ? <Contents c={contents} /> : values === "loading" ? <p className="g3d-panel__note">Looking up its bodies…</p> : null}
      {a?.pois.slice(0, POIS_SHOWN).map((p) => (
        <p key={p.name} className="g3d-more__poi">
          {p.url ? (
            <a className="carriers-source-link" href={p.url} target="_blank" rel="noreferrer">
              {p.name}
            </a>
          ) : (
            <strong>{p.name}</strong>
          )}{" "}
          <span className="dim">
            {p.typeLabel}
            {p.rating != null ? ` · rated ${p.rating.toFixed(1)} of 10` : ""}
          </span>
          {p.summary ? <span className="g3d-more__text">{p.summary}</span> : null}
        </p>
      ))}
      {a && a.pois.length > POIS_SHOWN ? <p className="g3d-panel__meta">{a.pois.length - POIS_SHOWN} more points of interest</p> : null}
      {a?.carriers.count ? (
        <p className="g3d-panel__meta" title="Where they were last seen; a carrier may have jumped since">
          {n(a.carriers.count)} fleet carrier{a.carriers.count === 1 ? "" : "s"} last seen here:{" "}
          {a.carriers.shown
            .map((c) => `${c.name || c.callsign}${c.lastSeenDays != null ? ` (${c.lastSeenDays ? `${n(c.lastSeenDays)} d ago` : "today"})` : ""}`)
            .join(", ")}
          {a.carriers.count > a.carriers.shown.length ? " …" : ""}
        </p>
      ) : null}
    </section>
  );
}
