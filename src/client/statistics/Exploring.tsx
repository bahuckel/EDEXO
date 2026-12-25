/** The Exobiology and Exploration tabs: the rank, the period's figures and what they were made of. */
import { fmtCrShort, fmtLy, fmtPct } from "@shared/format";
import { starTypeLabel } from "@shared/starTypeNames";
import type { StatisticsDTO, StatsSlice } from "@shared/statisticsWindows";
import { oneOf, usePersistedState } from "../usePersistedState";
import { whole } from "./measures";
import { BarList, Fact, Switch, type BarRow } from "./parts";
import { RankRow } from "./Ranks";
import { RecordsSection } from "./Records";

export function Exobiology({ d, s }: { d: StatisticsDTO; s: StatsSlice }) {
  const [by, setBy] = usePersistedState<"species" | "genus">("statistics.exobio", "species", oneOf("species", "genus"));
  const worth = s.species.reduce((t, x) => t + (x.credits ?? 0) * x.n, 0);
  const kinds = new Set(d.species.names.map((x) => x.name)).size;
  let rows: BarRow[];
  if (by === "species")
    rows = s.species.map((x) => ({ key: x.name, label: x.name, n: x.n, value: whole(x.n), extra: x.credits != null ? fmtCrShort(x.credits * x.n) : "" }));
  else {
    const g = new Map<string, { n: number; cr: number; kinds: number }>();
    for (const x of s.species) {
      const t = g.get(x.genus) ?? { n: 0, cr: 0, kinds: 0 };
      t.n += x.n;
      t.cr += (x.credits ?? 0) * x.n;
      t.kinds += 1;
      g.set(x.genus, t);
    }
    rows = [...g]
      .sort((a, b) => b[1].n - a[1].n)
      .map(([k, t]) => ({ key: k, label: k, sub: `${t.kinds} species`, n: t.n, value: whole(t.n), extra: fmtCrShort(t.cr) }));
  }
  return (
    <>
      <RankRow label="Exobiologist" e={d.ranks.exobio} />
      <div className="stats-cards">
        <Fact k="Finished" note={s.playedHours >= 1 ? `${(s.counts.exobio / s.playedHours).toFixed(1)} an hour played` : undefined}>
          {whole(s.counts.exobio)}
        </Fact>
        <Fact k="Different species" note={`${kinds} in all your journals`}>
          {whole(s.species.length)}
        </Fact>
        <Fact k="First footfalls">{whole(s.counts.footfalls)}</Fact>
        <Fact k="List price" note="before any first-footfall bonus">
          {fmtCrShort(worth)}
        </Fact>
        <Fact k="Sold" note={s.bioBonus > 0 ? `${fmtCrShort(s.bioBase)} + ${fmtCrShort(s.bioBonus)} bonus` : "no bonus"}>
          {fmtCrShort(s.bioBase + s.bioBonus)}
        </Fact>
      </div>
      <h3 className="stats-h3">
        What you finished
        <Switch label="Group by" value={by} options={[["species", "Species"], ["genus", "Genus"]]} onChange={setBy} />
      </h3>
      <BarList key={by} hue="exobio" rows={rows} empty="Nothing finished in this period." />
      {rows.length ? <p className="dim stats-note">How many, and what they are worth at Vista Genomics without a bonus.</p> : null}
    </>
  );
}

export function Exploration({ d, s }: { d: StatisticsDTO; s: StatsSlice }) {
  const [kind, setKind] = usePersistedState<"planets" | "stars">("statistics.worlds", "planets", oneOf("planets", "stars"));
  const c = s.counts;
  const shown = s.worlds.filter((w) => w.star === (kind === "stars"));
  const total = shown.reduce((t, w) => t + w.n, 0);
  return (
    <>
      <RankRow label="Explorer" e={d.ranks.explore} />
      <div className="stats-cards">
        <Fact k="Bodies scanned" note={s.playedHours >= 1 ? `${whole(c.bodies / s.playedHours)} an hour played` : undefined}>
          {whole(c.bodies)}
        </Fact>
        <Fact k="First discoveries" note={c.bodies ? `${fmtPct((c.firsts / c.bodies) * 100)} of what you scanned` : undefined}>
          {whole(c.firsts)}
        </Fact>
        <Fact k="Mapped">{whole(c.mapped)}</Fact>
        <Fact k="Honks" note={c.honks ? `${(c.bodies / c.honks).toFixed(1)} bodies a honk` : undefined}>
          {whole(c.honks)}
        </Fact>
        <Fact k="Jumps" note={c.jumps ? `${(c.ly / c.jumps).toFixed(1)} ly on average` : undefined}>
          {whole(c.jumps)}
        </Fact>
        <Fact k="Distance">{c.ly ? fmtLy(c.ly) : "0 ly"}</Fact>
        <Fact k="Landings">{whole(c.landings)}</Fact>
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
          value: whole(w.n),
          extra: fmtPct((w.n / total) * 100, (w.n / total) * 100 < 10 && w.n / total >= 0.01 ? 1 : 0),
        }))}
        empty="Nothing scanned in this period."
      />
      <RecordsSection />
    </>
  );
}

const sentence = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
