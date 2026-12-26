/**
 * The Boxels table's columns (moved out of Boxel.tsx, audit 2026-10-22). BoxelScreen still memoises
 * them on the same three values as before, so the callbacks they capture are exactly as fresh as they
 * were.
 */
import type { BoxelTableRowDTO, SavedBoxelDTO } from "@shared/boxel";
import { AGE_PATH_TEXT } from "@shared/systemDice";
import { scoopMark } from "@shared/predictedStarWords";
import { planetOddsWords } from "@shared/planetOdds";
import { biologyTitle, HOLDS_LIKELIER, holdsBand, holdsOdds, holdsPct, TECTONICAS_NAMED, worldsTitle, type HoldKey, type SystemHolds } from "@shared/systemHolds";
import { ageClassLine } from "@shared/systemAgeClass";
import { heliumRichWords } from "@shared/heliumRich";
import { CopySystemButton } from "../CopySystemButton";
import { ShowOnMapButton } from "../ShowOnMapButton";
import { Tooltip } from "../ui/Tooltip";
import type { Column } from "../ui/DataTable";
import { NOTABLE_SHORT } from "../boxelFilter";
import {
  fromIndex,
  lookupName,
  mainStarSortKey,
  NOTABLE_LABEL,
  oddsText,
  OTHER_STARS_SHOWN,
  predictedClassText,
  predictedStarLabel,
} from "./boxelLabels";
import { Done } from "../ui/glyphs";
import { fmtLyFull } from "@shared/format";

/** Above any system number a boxel can have (server/boxel.ts BOXEL_MAX_ROWS): rows past the shortest order sort after it. */
const BOXEL_ROWS = 100_000;

export function boxelColumns({
  byId,
  orders,
  order,
  knownMax,
  openRow,
  patch,
  setCutAsk,
  closePopup,
}: {
  byId: Map<string, SavedBoxelDTO>;
  /** The stops of the boxels flown in the shortest order, as the table answered them. */
  orders: ReadonlyMap<string, NonNullable<SavedBoxelDTO["order"]>>;
  order: Map<string, number>;
  knownMax: Map<string, number>;
  openRow: (r: BoxelTableRowDTO) => void;
  patch: (id: string, body: Record<string, unknown>) => Promise<unknown>;
  setCutAsk: (ask: { id: string; n: number }) => void;
  closePopup?: () => void;
}): Column<BoxelTableRowDTO>[] {
  /*
    A boxel flown in the shortest order (owner, 2026-12-04: "instead of printing the order under the filter, it should
    restructure the systems below"): its rows sort by their stop in that order, what is left first, then the rest by
    number; each stop shows the light years from the one before.
  */
  const stops = new Map<string, Map<number, { rank: number; ly: number | null; predicted: boolean }>>();
  for (const b of byId.values()) {
    const left = b.shortest ? orders.get(b.id) : undefined;
    if (!left?.length) continue;
    stops.set(b.id, new Map(left.map((o, rank) => [o.n, { rank, ly: o.ly, predicted: !!o.predicted }])));
  }
  return [
    {
      key: "n",
      label: "#",
      numeric: true,
      title:
        "The system's number in its boxel (rows of several boxels stay grouped by boxel). A boxel set to Shortest lists what is left in the shortest order from you, then the rest by number",
      value: (r) => {
        const stop = stops.get(r.boxelId)?.get(r.n);
        const within = stops.has(r.boxelId) ? (stop ? stop.rank : BOXEL_ROWS + r.n) : r.n;
        return (order.get(r.boxelId) ?? 0) * BOXEL_ROWS * 2 + within;
      },
      render: (r) => {
        const stop = stops.get(r.boxelId)?.get(r.n);
        if (!stop) return <span className="dim">{r.n}</span>;
        return (
          <span
            className="dim"
            title={`Stop ${stop.rank + 1} of the shortest order${stop.ly != null ? `: ${stop.predicted ? "about " : ""}${stop.ly.toLocaleString("en-US")} ly from the stop before${stop.predicted ? " (position predicted from its address)" : ""}` : ": no position yet, so it follows by number"}`}
          >
            {r.n}
            {stop.ly != null ? (
              <span className="boxel-stop-ly">
                {" "}
                {stop.predicted ? "≈" : ""}
                {stop.ly.toLocaleString("en-US")} ly
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: "sys",
      label: "System",
      value: (r) => r.name,
      render: (r) =>
        r.catalogue ? (
          <span
            className="boxel-sys dim"
            title="This number belongs to a catalogue star (HIP, HR, Gliese …): it carries its catalogue name in the game, and no system is called by this boxel name"
          >
            <s>{r.name}</s> catalogue star
          </span>
        ) : (
          <span className="boxel-sys">
            {r.name}
            {r.nebula != null ? (
              <span className="boxel-pn" title={`A planetary nebula${r.nebula ? ` (${r.nebula})` : ""}, on EDAstro's list`}>
                Planetary nebula
              </span>
            ) : null}
            <CopySystemButton system={r.name} />
            <ShowOnMapButton system={r.name} source="From your boxels" closePopup={closePopup} />
          </span>
        ),
    },
    {
      key: "flown",
      label: "Flown",
      title: "Flown (when you were last there), skipped, or not yet",
      value: (r) => (r.flown ? `2${r.visitedAt ?? ""}` : r.skipped ? "1" : null),
      render: (r) =>
        r.flown ? (
          <span
            className="fdb-dss"
            title={r.visitedAt ? `Last there ${r.visitedAt.slice(0, 16).replace("T", " ")}` : undefined}
          >
            <Done /> {r.visitedAt ? r.visitedAt.slice(0, 10) : "flown"}
          </span>
        ) : r.skipped ? (
          <span className="boxel-skipped">skipped</span>
        ) : r.onRoute ? (
          <span
            className="dim"
            title="Not flown yet: a route you plotted passes through it, or you targeted it in the galaxy map, so it exists"
          >
            on route
          </span>
        ) : r.catalogue ? (
          <span className="dim" title="A real star named by its catalogue, not by this boxel: not counted as unflown">
            catalogue
          </span>
        ) : r.gap ? (
          <span
            className="dim"
            title="Not recorded anywhere, but a higher system of this boxel is known: systems are numbered without gaps (mass codes a–g), so it exists"
          >
            exists
          </span>
        ) : (
          <span className="dim">—</span>
        ),
    },
    {
      key: "ly",
      label: "Distance",
      numeric: true,
      title:
        "Light years from where you are, again after every jump. ≈: seen nowhere (a route you plotted, your journals, Spansh), the position the system's address predicts. —: no position known",
      // The CSV keeps the ≈; the sort goes by the light years alone.
      value: (r) => (r.ly == null ? null : r.lyPredicted ? `≈ ${r.ly}` : r.ly),
      sortValue: (r) => r.ly ?? null,
      render: (r) =>
        r.ly == null ? (
          <span className="dim">—</span>
        ) : r.lyPredicted ? (
          <span className="boxel-from-index" title="Predicted from the system's address, not seen">
            ≈ {lyText(r.ly)}
          </span>
        ) : (
          <span>{lyText(r.ly)}</span>
        ),
    },
    {
      key: "main",
      label: "Main star",
      title:
        "Flown: the arrival star as you scanned it. Not flown: its class in the galaxy index (no luminosity). ≈: recorded nowhere, the class the system's address predicts, with its digit where that is sure (F3: 0 the hottest, 9 the coolest; mass code a: no class, “not scoopable” where the address says so; mass codes f to h: the likeliest type with its share — Wolf-Rayet, Herbig, black hole, O, B — and a rare one that is not the likeliest). The dot after a predicted star: green scoopable (90 % and more of such stars), a green ring likely scoopable (half and more), a purple ring likely not, purple not scoopable (under 10 %)",
      // The CSV: a prediction with odds lists them ("≈ Wolf-Rayet (WO) 61 %, B 20 %, …").
      value: (r) =>
        r.mainStar ??
        (r.predictedStar
          ? `≈ ${r.predictedStar.noScoop ? "not scoopable" : r.predictedStar.odds?.length ? oddsText(r.predictedStar) : (r.predictedStar.stage ?? predictedClassText(r.predictedStar))}${r.predictedStar.noScoop || !scoopMark(r.predictedStar) ? "" : ` · ${scoopMark(r.predictedStar)!.text}`}`
          : null),
      sortValue: mainStarSortKey,
      render: (r) => {
        const notOnSpansh =
          r.notOnSpansh && !r.from ? (
            <span
              className="dim"
              title={`Looked up: ${lookupName(r)} has no record of it — undiscovered, as far as anyone uploaded`}
            >
              not on {lookupName(r)}
            </span>
          ) : null;
        if (!r.mainStar && r.predictedStar) {
          const p = predictedStarLabel(r.predictedStar);
          const scoop = scoopMark(r.predictedStar);
          return (
            <span>
              <span className="boxel-from-index" title={p.title}>
                ≈ {p.text}
              </span>
              {scoop ? (
                <span
                  className={`boxel-scoop-dot boxel-scoop-dot--${scoop.kind}`}
                  title={scoop.title}
                  role="img"
                  aria-label={scoop.title}
                />
              ) : null}
              {notOnSpansh ? <> {notOnSpansh}</> : null}
            </span>
          );
        }
        return notOnSpansh ?? fromIndex(r, r.mainStar ?? "—");
      },
    },
    {
      key: "birthMass",
      label: "Birth mass",
      numeric: true,
      title:
        "The arrival star's birth mass, solar masses, from the system's own dice (roll 0 within its mass code's band; mass code a: roll 1). What the star is by now goes by its age (Main star)",
      value: (r) => r.dice?.birthMass ?? null,
      render: (r) =>
        r.dice ? (
          <span className="boxel-from-index">{r.dice.birthMass >= 10 ? r.dice.birthMass.toFixed(1) : r.dice.birthMass.toFixed(2)}</span>
        ) : (
          <span className="dim">—</span>
        ),
    },
    {
      key: "agePath",
      label: "Age",
      title:
        "How the system's age is made, from its own dice: window (the boxel's age window, shared by its systems), young (on its own dice), old (the window, made older)",
      value: (r) => (r.dice ? AGE_PATH_TEXT[r.dice.path].short : null),
      render: (r) =>
        r.dice ? (
          <span className="boxel-from-index" title={AGE_PATH_TEXT[r.dice.path].title}>
            {AGE_PATH_TEXT[r.dice.path].short}
          </span>
        ) : (
          <span className="dim">—</span>
        ),
    },
    {
      key: "stars",
      label: "Other stars",
      value: (r) => (r.from ? r.otherStars.length : null),
      // Two, then "+3 more" with the rest on hover (owner, 2026-10-05: the field had no limit).
      render: (r) =>
        r.otherStars.length ? (
          <span className="boxel-stars">
            {fromIndex(r, r.otherStars.slice(0, OTHER_STARS_SHOWN).join(", "))}
            {r.otherStars.length > OTHER_STARS_SHOWN ? (
              <Tooltip
                text={r.otherStars.slice(OTHER_STARS_SHOWN).join(", ")}
                className="boxel-stars__more"
              >
                <span tabIndex={0}>+{r.otherStars.length - OTHER_STARS_SHOWN} more</span>
              </Tooltip>
            ) : null}
          </span>
        ) : (
          <span className="dim">—</span>
        ),
    },
    {
      key: "bodies",
      label: "Bodies",
      numeric: true,
      title:
        "Flown: bodies you scanned, of the count the FSS gave. Not flown: the bodies the galaxy index knows. ≈: nothing known, how many bodies systems with its dice hold, and how often a gas giant (GG; marked when clearly likelier than the mass code's average). He-rich: the boxel's gas giants read enough helium that helium-rich gas giants are likely (your gas giant scans there, else EDAstro's)",
      // The CSV keeps the ≈, the gas giant share and the helium mark; the sort goes by the count.
      value: (r) =>
        r.bodies?.total ??
        r.bodies?.scanned ??
        (r.planetOdds || r.heliumRich
          ? [r.planetOdds ? planetOddsWords(r.planetOdds, r.holds).csv : null, r.heliumRich ? heliumRichWords(r.heliumRich).csv : null]
              .filter(Boolean)
              .join(" · ")
          : null),
      sortValue: (r) => r.bodies?.total ?? r.bodies?.scanned ?? r.planetOdds?.bodies ?? null,
      render: (r) =>
        !r.bodies ? (
          <>
            {r.planetOdds ? <PlanetOddsCell odds={r.planetOdds} holds={r.holds} /> : r.heliumRich ? null : <span className="dim">—</span>}
            {r.heliumRich ? <HeliumRichMark h={r.heliumRich} /> : null}
          </>
        ) : r.bodies.scanned == null ? (
          fromIndex(r, String(r.bodies.total ?? "—"))
        ) : (
          <span
            className={r.bodies.total != null && r.bodies.scanned >= r.bodies.total ? "fdb-dss" : undefined}
          >
            {r.bodies.scanned}
            {r.bodies.total != null ? `/${r.bodies.total}` : ""}
          </span>
        ),
    },
    {
      key: "notable",
      label: "Notable",
      title:
        "Earth-like, water and ammonia worlds, other terraformables, Helium gas giants (the exact class) and green gas giants. Green and Helium gas giants only from your journals: the galaxy index has no gas giants of those classes. ≈: nobody has scanned it, how often a system like it holds an Earth-like, water or ammonia world",
      value: (r) => (r.notables.length ? r.notables.reduce((t, x) => t + (x.n ?? 1), 0) : worldsShown(r) ? r.holds!.valuable : null),
      render: (r) =>
        r.notables.length ? (
          <span
            className={`boxel-notables${r.from === "index" || r.from === "lookup" ? " boxel-from-index" : ""}`}
          >
            {r.notables.map((x) => (
              <span key={x.kind} className="boxel-notable" title={NOTABLE_LABEL[x.kind]}>
                {NOTABLE_SHORT[x.kind]}
                {x.n != null && x.n > 1 ? ` ×${x.n}` : ""}
              </span>
            ))}
          </span>
        ) : worldsShown(r) ? (
          <HoldsCell holds={r.holds!} k="valuable" title={worldsTitle(r.holds!)} />
        ) : (
          <span className="dim">—</span>
        ),
    },
    {
      key: "bio",
      label: "Biology",
      title:
        "Flown: biology signals you saw and the species you logged, with what EDSM and Spansh recorded. Not flown: the galaxy index's records. ≈: nothing recorded, how often a system like it holds biology: by its main star, the boxel's metallicity and its dice, with Stratum Tectonicas (Tec) named where one such system in ten or more holds it",
      value: (r) =>
        r.bio?.seen || r.bio?.species.length
          ? r.bio.species.length * 1000 + (r.bio.signals ?? 1)
          : r.bioOdds
            ? r.bioOdds.chance
            : r.bio
              ? 0
              : null,
      render: (r) => {
        if (r.bioOdds && !r.bio?.seen && !r.bio?.species.length) return <BioOddsCell odds={r.bioOdds} holds={r.holds} />;
        if (!r.bio) return <span className="dim">—</span>;
        const signals = r.bio.signals ? `${r.bio.signals} signal${r.bio.signals === 1 ? "" : "s"}` : "";
        if (r.bio.species.length)
          return (
            <span className="boxel-bio">
              {signals ? <span className="dim">{signals}: </span> : null}
              {r.bio.species.join(", ")}
            </span>
          );
        return (
          <span className="dim">
            {signals || (r.bio.seen ? "signals, species not logged" : "none recorded")}
          </span>
        );
      },
    },
    {
      key: "act",
      label: "",
      value: () => null,
      render: (r) => {
        const b = byId.get(r.boxelId);
        return (
          <span className="boxel-row__actions">
            <button
              type="button"
              className="fdb-chip"
              title={
                r.flown
                  ? "Open it in EDEXO, from your journals"
                  : "Not flown: found on Spansh, then opened in EDEXO"
              }
              onClick={() => openRow(r)}
            >
              {/* One name whichever way it opens (review P6): from your journals, or found on Spansh first. */}
              Open
            </button>
            {b && !r.flown ? (
              <button
                type="button"
                className={`fdb-chip${r.skipped ? " fdb-chip--on" : ""}`}
                aria-pressed={r.skipped}
                title="Skipped: not flown, but it counts as done for this boxel"
                onClick={() => void patch(b.id, { skip: r.n, on: !r.skipped })}
              >
                {r.skipped ? "Unskip" : "Skip"}
              </button>
            ) : null}
            {b && r.n >= 1 && r.n > (knownMax.get(b.id) ?? -1) ? (
              <button
                type="button"
                className="fdb-chip boxel-x"
                aria-label={`Delete -${r.n} and every system after it`}
                title="Delete this system and every one after it (a last number typed too high)"
                onClick={() => setCutAsk({ id: b.id, n: r.n })}
              >
                ×
              </button>
            ) : null}
          </span>
        );
      },
    },
  ];
}

/** The Distance column: "here" in his own system, else whole light years past 100 (no kly: far rows must differ). */
const lyText = (ly: number) => (ly < 1 ? "here" : fmtLyFull(ly));

const THIRD_LABEL: Record<NonNullable<NonNullable<BoxelTableRowDTO["bioOdds"]>["third"]>, string> = {
  light: "lightest third",
  middle: "middle third",
  heavy: "heaviest third",
};

const PATH_LABEL: Record<NonNullable<NonNullable<BoxelTableRowDTO["bioOdds"]>["path"]>, string> = {
  A: "a system whose age comes from the boxel's window",
  young: "a young system",
  old: "an old system",
};

/** "≈ 10 · GG 38 %" for a system nobody has scanned: what systems with its dice hold (shared/planetOdds.ts). */
function PlanetOddsCell({ odds, holds }: { odds: NonNullable<BoxelTableRowDTO["planetOdds"]>; holds?: BoxelTableRowDTO["holds"] }) {
  const w = planetOddsWords(odds, holds);
  return (
    <span className="boxel-from-index boxel-planet-odds" title={w.title}>
      {w.bodies}{" "}
      <span className={`boxel-planet-gg${w.likelier ? " boxel-planet-gg--likelier" : ""}`}>{w.gasGiants}</span>
    </span>
  );
}

/** "He-rich 32 %" after the planet odds: a boxel whose gas giants read enough helium (shared/heliumRich.ts). */
function HeliumRichMark({ h }: { h: NonNullable<BoxelTableRowDTO["heliumRich"]> }) {
  const w = heliumRichWords(h);
  return (
    <span className={`boxel-from-index boxel-helium-rich${h.ggShare >= 0.5 ? " boxel-helium-rich--likely" : ""}`} title={w.title}>
      {w.text}
    </span>
  );
}

/** Nobody has scanned it: the chance of a valuable world stands in the Notable column. */
const worldsShown = (r: BoxelTableRowDTO) => !!r.holds && !r.flown && !r.bodies;

/** "≈ 14 %": how often a system like it holds such a world, marked where it is likelier than the mass code's average. */
function HoldsCell({ holds, k, title }: { holds: SystemHolds; k: HoldKey; title: string }) {
  return (
    <span className={`boxel-from-index${holdsBand(holds, k) === "high" ? " boxel-bio-likelier" : ""}`} title={`${title}${holds.age ? `\n${ageClassLine(holds.age)}` : ""}`}>
      {holdsOdds(holds[k])}
    </span>
  );
}

/** "≈ 32 %" for a system nobody has recorded biology in: the share of systems like it that hold some, and Stratum Tectonicas where that is likely. */
function BioOddsCell({ odds, holds }: { odds: NonNullable<BoxelTableRowDTO["bioOdds"]>; holds?: SystemHolds }) {
  const ratio = odds.average > 0 ? odds.chance / odds.average : 1;
  const star = odds.third ? `, its star born among the ${THIRD_LABEL[odds.third]} of its mass code` : "";
  const title =
    `Nothing recorded here. ${holds ? biologyTitle({ ...holds, bio: odds.chance }) : `${holdsPct(odds.chance)} of systems like it hold a body with biology.`}` +
    (odds.path ? `\nIts dice: ${PATH_LABEL[odds.path]}${star}.` : "") +
    (odds.boxel
      ? `\nSharpened by ${odds.boxel.systems} system${odds.boxel.systems === 1 ? "" : "s"} of this boxel you scanned whole: boxels hold biology alike (${odds.boxel.change >= 0 ? "+" : "−"}${(Math.abs(odds.boxel.change) * 100).toFixed(1)} points).`
      : "") +
    (odds.age ? `\n${ageClassLine(odds.age)}` : "");
  return (
    <span className={`boxel-from-index${ratio >= HOLDS_LIKELIER ? " boxel-bio-likelier" : ""}`} title={title}>
      {holdsOdds(odds.chance)}
      {holds && holds.tectonicas >= TECTONICAS_NAMED ? <span className="boxel-tectonicas"> Tec {holdsPct(holds.tectonicas)}</span> : null}
    </span>
  );
}
