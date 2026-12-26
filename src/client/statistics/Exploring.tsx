/** The Exobiology and Exploration tabs: the rank, the period's figures and what they were made of. */
import { fmtCrShort, fmtPct } from "@shared/format";
import { starTypeLabel } from "@shared/starTypeNames";
import { FOOTFALL_BONUS, type StatisticsDTO, type StatsSlice } from "@shared/statisticsWindows";
import { oneOf, usePersistedState } from "../usePersistedState";
import { figure, measureInfo, whole } from "./measures";
import { BarList, Fact, Switch, type BarRow } from "./parts";
import { RankRow } from "./Ranks";
import { RecordsSection } from "./Records";

/** `hours`: the hours played when the figures are by the hour. */
export function Exobiology({ d, s, hours }: { d: StatisticsDTO; s: StatsSlice; hours: number | null }) {
  const [by, setBy] = usePersistedState<"species" | "genus">("statistics.exobio", "species", oneOf("species", "genus"));
  const list = s.species.reduce((t, x) => t + (x.credits ?? 0) * x.n, 0);
  const bonus = s.species.reduce((t, x) => t + bonusOf(x), 0);
  const kinds = new Set(d.species.names.map((x) => x.name)).size;
  let rows: BarRow[];
  if (by === "species")
    rows = s.species.map((x) => ({
      key: x.name,
      label: x.name,
      sub: firstsWord(x),
      n: x.n,
      value: figure(x.n, hours),
      extra: x.credits != null ? figure(x.credits * x.n + bonusOf(x), hours, fmtCrShort) : "",
    }));
  else {
    const g = new Map<string, { n: number; cr: number; kinds: number }>();
    for (const x of s.species) {
      const t = g.get(x.genus) ?? { n: 0, cr: 0, kinds: 0 };
      t.n += x.n;
      t.cr += (x.credits ?? 0) * x.n + bonusOf(x);
      t.kinds += 1;
      g.set(x.genus, t);
    }
    rows = [...g]
      .sort((a, b) => b[1].n - a[1].n)
      .map(([k, t]) => ({ key: k, label: k, sub: `${t.kinds} species`, n: t.n, value: figure(t.n, hours), extra: figure(t.cr, hours, fmtCrShort) }));
  }
  return (
    <>
      <RankRow label="Exobiologist" e={d.ranks.exobio} />
      <div className="stats-cards">
        <Fact k="Finished" note={hours != null ? `${whole(s.counts.exobio)} in all` : s.playedHours >= 1 ? `${(s.counts.exobio / s.playedHours).toFixed(1)} an hour played` : undefined}>
          {figure(s.counts.exobio, hours)}
        </Fact>
        <Fact k="Different species" note={`${kinds} in all your journals`}>
          {whole(s.species.length)}
        </Fact>
        <Fact k="First footfalls">{figure(s.counts.footfalls, hours)}</Fact>
        <Fact k="Worth" note={bonus > 0 ? `${figure(list, hours, fmtCrShort)} + ${figure(bonus, hours, fmtCrShort)} first-footfall bonus` : "no first-footfall bonus"}>
          {figure(list + bonus, hours, fmtCrShort)}
        </Fact>
        <Fact k="Sold" note={s.bioBonus > 0 ? `${figure(s.bioBase, hours, fmtCrShort)} + ${figure(s.bioBonus, hours, fmtCrShort)} bonus` : "no bonus"}>
          {figure(s.bioBase + s.bioBonus, hours, fmtCrShort)}
        </Fact>
      </div>
      <h3 className="stats-h3">
        What you finished
        <Switch label="Group by" value={by} options={[["species", "Species"], ["genus", "Genus"]]} onChange={setBy} />
      </h3>
      <BarList key={by} hue="exobio" rows={rows} empty="Nothing finished in this period." />
      {rows.length ? <p className="dim stats-note">
          How many, and what they are worth at Vista Genomics with the first-footfall bonus (×5) where it is yours: as paid when sold, by the body until then.
        </p> : null}
    </>
  );
}

export function Exploration({ d, s, hours }: { d: StatisticsDTO; s: StatsSlice; hours: number | null }) {
  const [kind, setKind] = usePersistedState<"planets" | "stars">("statistics.worlds", "planets", oneOf("planets", "stars"));
  const c = s.counts;
  const shown = s.worlds.filter((w) => w.star === (kind === "stars"));
  const total = shown.reduce((t, w) => t + w.n, 0);
  return (
    <>
      <RankRow label="Explorer" e={d.ranks.explore} />
      <div className="stats-cards">
        <Fact k="Bodies scanned" note={hours != null ? `${whole(c.bodies)} in all` : s.playedHours >= 1 ? `${whole(c.bodies / s.playedHours)} an hour played` : undefined}>
          {figure(c.bodies, hours)}
        </Fact>
        <Fact k="First discoveries" note={c.bodies ? `${fmtPct((c.firsts / c.bodies) * 100)} of what you scanned` : undefined}>
          {figure(c.firsts, hours)}
        </Fact>
        <Fact k="Mapped">{figure(c.mapped, hours)}</Fact>
        <Fact k="Honks" note={c.honks ? `${(c.bodies / c.honks).toFixed(1)} bodies a honk` : undefined}>
          {figure(c.honks, hours)}
        </Fact>
        <Fact k="Jumps" note={c.jumps ? `${(c.ly / c.jumps).toFixed(1)} ly on average` : undefined}>
          {figure(c.jumps, hours)}
        </Fact>
        <Fact k="Distance">{figure(c.ly, hours, measureInfo("ly").fmt)}</Fact>
        <Fact k="Landings">{figure(c.landings, hours)}</Fact>
      </div>
      <h3 className="stats-h3">
        What you scanned
        <Switch label="Show" value={kind} options={[["planets", "Planets"], ["stars", "Stars"]]} onChange={setKind} />
      </h3>
      <BarList
        key={kind}
        rows={shown.map((w) => ({
          key: w.name,
          label: w.star ? sentence(starTypeLabel(w.name)) : w.name,
          n: w.n,
          value: figure(w.n, hours),
          extra: fmtPct((w.n / total) * 100, (w.n / total) * 100 < 10 && w.n / total >= 0.01 ? 1 : 0),
        }))}
        empty="Nothing scanned in this period."
      />
      <RecordsSection />
    </>
  );
}

type Finished = StatsSlice["species"][number];
const bonusOf = (x: Finished): number => (x.credits ?? 0) * FOOTFALL_BONUS * x.firsts;
const firstsWord = (x: Finished): string | undefined => (x.firsts ? (x.firsts === x.n ? "first footfall" : `${whole(x.firsts)} with first footfall`) : undefined);

const sentence = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
