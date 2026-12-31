/**
 * A Spansh route's stops (SpanshRouteDrawer.tsx), with the stars between two of them. Spansh's own where it names them
 * (its neutron plotter does), else systems EDEXO-API knows within the route's range (useBetween.ts); jumps where it knows
 * none are counted on the next row (JumpRows.tsx listJumps).
 * A stop left out has no jump, and the way to the next one is counted from the last one flown to (shared/spanshWays.ts).
 */
import { memo, useMemo } from "react";
import { FlaskConical } from "lucide-react";
import type { BetweenAskDTO, BetweenStopDTO } from "@shared/dto/neutron";
import type { SpanshRouteDTO, SpanshRouteStopDTO } from "@shared/dto/spanshRoute";
import { fmtCrShort } from "@shared/format";
import { spanshDrive, spanshWays, type SpanshWay } from "@shared/spanshWays";
import { CopySystemButton } from "../CopySystemButton";
import { betweenKey, useBetween } from "../neutronDrawer/useBetween";
import { BetweenRow, Boosted, Length, listJumps } from "./JumpRows";

type Pt = { x: number; y: number; z: number };

/** The stop flown to next (its index in the route), and the stars the game's own plot has on the way to it. */
export interface SpanshNext {
  stop: number;
  stars: readonly BetweenStopDTO[] | null;
}

/** A stop's bodies and their species, two lines at most; the whole list on hover. */
function SpeciesLine({ stop }: { stop: SpanshRouteStopDTO }) {
  const text = stop.bodies
    .map((b) => `${b.name.startsWith(stop.name) ? b.name.slice(stop.name.length).trim() : b.name}${b.species.length ? `: ${b.species.map((x) => x.name).join(", ")}` : ""}`)
    .join(" · ");
  return (
    <small className="g3d-neutron-worth g3d-spansh-species" title={text}>
      {text}
    </small>
  );
}

const NO_STARS: readonly BetweenStopDTO[] = [];

/** A stop with the stars before it. Drawn again only when its own way changes: a long route's stars come in one stretch at a time. */
const StopRows = memo(function StopRows({
  s,
  i,
  from,
  way,
  known,
  plotted,
  next,
  carrier,
  value,
  onToggle,
  onFocus,
}: {
  s: SpanshRouteStopDTO;
  i: number;
  /** The stop flown from. */
  from: SpanshRouteStopDTO | null;
  /** Null: the start, or a stop left out. */
  way: SpanshWay | null;
  known: readonly BetweenStopDTO[];
  plotted: boolean;
  next: boolean;
  carrier: boolean;
  /** EDEXO's value beside Spansh's; undefined: a route without values; null: not read yet. */
  value: number | null | undefined;
  onToggle: (i: number) => void;
  onFocus: (p: Pt) => void;
}) {
  const off = i > 0 && !way;
  // Every jump before the one to the stop itself; not worked out yet: a row without a star. A carrier's jumps have none,
  // also when the game has the ship's own way to the stop plotted.
  const stars = Array.from({ length: carrier ? 0 : plotted ? known.length : way ? way.jumps - 1 : 0 }, (_, n) => known[n] ?? null);
  const { rows, end } = listJumps(stars, from, s);
  const h = { name: s.name, boosted: way?.boosted ? 1 : 0 };
  const lower = value != null && s.valueCr > 0 && value < s.valueCr * 0.5;
  const cls = [off ? "is-dropped" : "", next ? "is-next" : ""].filter(Boolean).join(" ");
  return (
    <>
      {rows.map((r) => (
        <BetweenRow key={r.last} s={r.star} jump={r} h={h} plotted={plotted} onFocus={onFocus}>
          {value !== undefined ? (
            <>
              <td />
              <td />
            </>
          ) : null}
        </BetweenRow>
      ))}
      <tr className={cls || undefined}>
        <td>{i > 0 ? <input type="checkbox" checked={!off} aria-label={`Fly to ${s.name}`} onChange={() => onToggle(i)} /> : i}</td>
        <td>
          <button type="button" className="g3d-linkbtn" onClick={() => onFocus(s)}>
            {s.name}
          </button>{" "}
          <CopySystemButton system={s.name} />
          {next ? <span className="dim"> · next</span> : null}
          {s.neutron ? <small className="g3d-neutron-worth"> neutron star</small> : null}
          {s.refuel ? <small className="g3d-neutron-worth"> {carrier ? "restock tritium" : "refuel"}</small> : null}
          {value !== undefined && s.bodies.length ? <SpeciesLine stop={s} /> : null}
        </td>
        <td>
          {way?.boosted && end.first === 0 ? <Boosted title="One supercharged jump." /> : null}
          {way?.inject ? (
            <span className="g3d-neutron-inject" title="Spansh counts on an FSD injection for this jump">
              <FlaskConical className="g3d-neutron-ico" aria-label="FSD injection" />{" "}
            </span>
          ) : null}
          {carrier && way && way.jumps > 1 ? `${way.jumps} jumps` : way ? <Length jump={end} h={h} /> : null}
        </td>
        {value !== undefined ? (
          <>
            <td>{s.valueCr ? fmtCrShort(s.valueCr) : "—"}</td>
            <td title={lower ? "EDEXO expects under half of Spansh's value here" : undefined}>{value == null ? "…" : `${fmtCrShort(value)}${lower ? " ▼" : ""}`}</td>
          </>
        ) : null}
      </tr>
    </>
  );
});

/** What the rows between the stops are, where there are any. */
function rowsNote(asked: boolean, named: boolean): string | null {
  if (!asked && !named) return null;
  const whose = !asked
    ? "Between the stops these are the systems Spansh planned"
    : `Between the stops these are ${named ? "Spansh's own systems, and where it names none, ones" : "systems"} EDEXO-API knows within the route's range`;
  const none = asked ? " Where it knows none, the next row says how many jumps it is." : "";
  return `${whose}.${none} Plot the stop itself in the galaxy map: the game may take other stars on the way.`;
}

export function SpanshStopTable({
  route,
  dropped,
  valued,
  valueOf,
  next,
  onToggle,
  onFocus,
}: {
  route: SpanshRouteDTO;
  dropped: ReadonlySet<number>;
  /** Exobiology and road to riches: Spansh's value of each stop beside EDEXO's (`valueOf`, null while it is read). */
  valued: boolean;
  valueOf: (s: SpanshRouteStopDTO) => number | null;
  /** While this route is the one flown. */
  next: SpanshNext | null;
  onToggle: (i: number) => void;
  onFocus: (p: Pt) => void;
}) {
  const carrier = route.kind === "carrier";
  const ways = useMemo(() => spanshWays(route, (i) => !dropped.has(i)), [route, dropped]);
  const asks = useMemo(() => {
    const drive = spanshDrive(route);
    return ways.map((w, i): BetweenAskDTO | null => {
      if (!w || carrier || w.stars || w.jumps < 2 || w.ly <= 0) return null;
      const [a, b] = [route.stops[w.from]!, route.stops[i]!];
      return { from: { x: a.x, y: a.y, z: a.z }, to: { name: b.name, x: b.x, y: b.y, z: b.z }, jumps: w.jumps, boosted: w.boosted, ...drive, scoop: false, inject: null };
    });
  }, [route, ways, carrier]);
  const between = useBetween(asks.filter((a, i): a is BetweenAskDTO => a != null && !(next?.stop === i && next.stars)));
  const note = rowsNote(asks.some((a) => a != null), ways.some((w) => w?.stars != null));
  return (
    <>
      {note ? <p className="g3d-panel__note">{note}</p> : null}
      <table className="fdb-table g3d-neutron-table" data-testid="spansh-stops">
        <thead>
          <tr>
            <th>Fly</th>
            <th>System</th>
            <th title="How far each jump goes">Jump</th>
            {valued ? (
              <>
                <th title="Spansh's value of the stop">Spansh</th>
                <th title="EDEXO's value of the stop">EDEXO</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {route.stops.map((s, i) => {
            const way = ways[i] ?? null;
            const ask = asks[i];
            const plotted = next?.stop === i ? next.stars : null;
            return (
              <StopRows
                key={`${s.name}-${i}`}
                s={s}
                i={i}
                from={way ? route.stops[way.from]! : null}
                way={way}
                known={plotted ?? way?.stars ?? (ask ? between(betweenKey(ask)) : NO_STARS)}
                plotted={plotted != null}
                next={next?.stop === i}
                carrier={carrier}
                value={valued ? valueOf(s) : undefined}
                onToggle={onToggle}
                onFocus={onFocus}
              />
            );
          })}
        </tbody>
      </table>
    </>
  );
}
