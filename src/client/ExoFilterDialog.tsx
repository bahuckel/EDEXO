/**
 * The exobiology filter's window (owner, 2026-12-23: "everything that is remotely viable goes in the filter window"),
 * opened by the Filter button above the candidate list and in the Simple look. Every change counts at once; the server
 * keeps it (POST /api/settings/exo-filter) and every screen follows.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  EMPTY_EXO_FILTER,
  exoFilterRules,
  exoFilterView,
  type ExoFilter,
  type ExoFilterCodex,
  type ExoFilterCodexKind,
  type ExoFilterFootfall,
} from "@shared/exoFilter";
import { RARITY_TIERS } from "@shared/speciesRarity";
import { fmtCrRangeShort, fmtCrShort } from "@shared/format";
import type { BodyComputed, EncyclopediaSpeciesRowDTO } from "@shared/types";
import { Dialog } from "./ui/Dialog";
import { Select } from "./ui/Select";
import { Disclosure } from "./ui/glyphs";
import { loadRows, rowsCache } from "./encyclopedia/data";
import { splitGenusName } from "./exoFilterGenera";

/** This long after his last click the window follows the server again. */
const SETTLE_MS = 2000;

const CODEX_OPTIONS: { value: ExoFilterCodex; label: string }[] = [
  { value: "any", label: "Does not matter" },
  { value: "also", label: "Always show, even outside the rest" },
  { value: "only", label: "Show nothing else" },
];
const CODEX_KIND_OPTIONS: { value: ExoFilterCodexKind; label: string }[] = [
  { value: "region", label: "New to you in this region" },
  { value: "anywhere", label: "New to you anywhere" },
  { value: "first", label: "Logged by nobody in this region" },
];
const FOOTFALL_OPTIONS: { value: ExoFilterFootfall; label: string }[] = [
  { value: "any", label: "Does not matter" },
  { value: "possible", label: "Not known to be taken" },
  { value: "free", label: "Known to be free" },
];

/** "1,500", "1 500" and "1500" are the same number, "1,5" is one and a half. NaN when it is none. */
function readNumber(text: string): number {
  const t = text.replace(/\s/g, "");
  return Number(/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, "") : t.replace(",", "."));
}

/** A number that may be left empty ("no limit"), saved on Enter or when the field is left. */
function OptionalNumber({
  value,
  scale = 1,
  onCommit,
  label,
  placeholder = "any",
}: {
  value: number | null;
  /** Shown as `value / scale` (credits typed in millions). */
  scale?: number;
  onCommit: (v: number | null) => void;
  label: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = value == null ? "" : String(Number((value / scale).toFixed(6)));
  const commit = () => {
    if (draft == null) return;
    setDraft(null);
    const n = readNumber(draft);
    if (!Number.isFinite(n)) return;
    const next = n > 0 ? Number((n * scale).toFixed(6)) : null;
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      className="exo-filter__num"
      aria-label={label}
      placeholder={placeholder}
      value={draft ?? shown}
      onChange={(ev) => setDraft(ev.target.value)}
      onBlur={commit}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") commit();
      }}
    />
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="exo-filter__row" title={hint}>
      <span className="exo-filter__label">{label}</span>
      <span className="exo-filter__field">{children}</span>
    </div>
  );
}

type Genus = { dir: string; name: string; species: EncyclopediaSpeciesRowDTO[] };

function generaOf(rows: readonly EncyclopediaSpeciesRowDTO[]): Genus[] {
  const by = new Map<string, Genus>();
  for (const r of rows) {
    const g = by.get(r.entry.genusDataDir);
    if (g) g.species.push(r);
    else by.set(r.entry.genusDataDir, { dir: r.entry.genusDataDir, name: r.entry.genus, species: [r] });
  }
  for (const g of by.values()) g.species.sort((a, b) => (b.priceCredits ?? 0) - (a.priceCredits ?? 0));
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const priceRange = (g: Genus): string => {
  const p = g.species.map((s) => s.priceCredits ?? 0).filter((n) => n > 0);
  return p.length ? fmtCrRangeShort(Math.min(...p), Math.max(...p)) : "—";
};

function GenusRow({ genus, filter, change }: { genus: Genus; filter: ExoFilter; change: (p: Partial<ExoFilter>) => void }) {
  const [open, setOpen] = useState(false);
  const off = filter.hiddenGenera.includes(genus.dir);
  const ids = genus.species.map((s) => s.entry.id);
  const hiddenHere = off ? ids.length : ids.filter((id) => filter.hiddenSpecies.includes(id)).length;
  const setGenus = (on: boolean) =>
    change({
      hiddenGenera: on ? filter.hiddenGenera.filter((d) => d !== genus.dir) : [...filter.hiddenGenera, genus.dir],
      hiddenSpecies: filter.hiddenSpecies.filter((id) => !ids.includes(id)),
    });
  const setSpecies = (id: string, on: boolean) => {
    // Out of a genus that is off, one species alone can come back: the others are then off by themselves.
    const others = off ? ids.filter((x) => x !== id) : filter.hiddenSpecies.filter((x) => ids.includes(x) && x !== id);
    const here = on ? others : [...others, id];
    const elsewhere = filter.hiddenSpecies.filter((x) => !ids.includes(x));
    const all = here.length === ids.length;
    change({
      hiddenGenera: all ? [...filter.hiddenGenera.filter((d) => d !== genus.dir), genus.dir] : filter.hiddenGenera.filter((d) => d !== genus.dir),
      hiddenSpecies: all ? elsewhere : [...elsewhere, ...here],
    });
  };
  return (
    <li className="exo-filter__genus">
      <div className="exo-filter__genus-head">
        <label>
          <input
            type="checkbox"
            checked={hiddenHere === 0}
            ref={(el) => {
              if (el) el.indeterminate = hiddenHere > 0 && hiddenHere < ids.length;
            }}
            onChange={() => setGenus(hiddenHere > 0)}
          />
          <span>{genus.name}</span>
        </label>
        <span className="exo-filter__price">{priceRange(genus)}</span>
        <button type="button" className="exo-filter__more" aria-expanded={open} onClick={() => setOpen(!open)} title="Its species, one by one">
          <Disclosure open={open} /> {hiddenHere > 0 && hiddenHere < ids.length ? `${ids.length - hiddenHere} of ${ids.length}` : ids.length}
        </button>
      </div>
      {open ? (
        <ul className="exo-filter__species">
          {genus.species.map((s) => (
            <li key={s.entry.id}>
              <label>
                <input
                  type="checkbox"
                  checked={!off && !filter.hiddenSpecies.includes(s.entry.id)}
                  onChange={(ev) => setSpecies(s.entry.id, ev.target.checked)}
                />
                <span>{splitGenusName(genus.name, s.entry.displayName)}</span>
              </label>
              <span className="exo-filter__price">{s.priceCredits != null ? fmtCrShort(s.priceCredits) : "—"}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function ExoFilterDialog({
  filter,
  bodies,
  onChange,
  onClose,
}: {
  filter: ExoFilter;
  /** The system's bodies, for "3 of 7 bodies here match". */
  bodies: readonly BodyComputed[];
  /** The whole filter, after each change. */
  onChange: (f: ExoFilter) => void;
  onClose: () => void;
}) {
  /*
    His change shows at once. While he is clicking, the filter the server sends back can still be the one from a click
    or two ago, and taking it over would lose the newer clicks: so what he sees is his own until he pauses.
  */
  const [draft, setDraft] = useState<ExoFilter>(filter);
  const [busy, setBusy] = useState(false);
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!busy) setDraft(filter);
  }, [filter, busy]);
  useEffect(() => () => clearTimeout(pause.current), []);
  const change = (p: Partial<ExoFilter>) => {
    const next = { ...draft, ...p };
    setDraft(next);
    setBusy(true);
    clearTimeout(pause.current);
    pause.current = setTimeout(() => setBusy(false), SETTLE_MS);
    onChange(next);
  };
  const [rows, setRows] = useState<EncyclopediaSpeciesRowDTO[] | null>(rowsCache);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadRows().then(
      (r) => live && setRows(r),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, []);
  const genera = useMemo(() => (rows ? generaOf(rows) : []), [rows]);
  const prices = useMemo(() => (rows ?? []).map((r) => r.priceCredits ?? 0).filter((n) => n > 0), [rows]);
  const rules = exoFilterRules(draft);
  const known = bodies.filter((b) => !b.state.autoScanOnly);
  const matching = known.filter((b) => exoFilterView(b, draft).match).length;

  return (
    <Dialog
      title="Exobiology filter"
      className="exo-filter"
      onClose={onClose}
      helpTitle="What the filter does"
      help={
        <>
          <p>
            The filter chooses what you see on the body tabs, in the candidate list, on the HUD and on the System map. It
            does not change any prediction: a species you hide still counts against the others, so every chance stays the
            same.
          </p>
          <p>
            Bodies without a match go to the back of the tabs. The app does not open them by itself and the previous / next
            body keys skip them; a click still opens one.
          </p>
          <p>Species you sampled or scanned on a body are always shown there. Sale values, discoveries and achievements do not use the filter.</p>
        </>
      }
    >
      <div className="modal-body exo-filter__body">
        <div className="exo-filter__state" role="status">
          <span>
            {rules === 0 ? "Everything is shown." : `${rules} rule${rules === 1 ? "" : "s"} set.`}
            {known.length ? ` ${matching} of ${known.length} bod${known.length === 1 ? "y" : "ies"} here match${matching === 1 ? "es" : ""}.` : ""}
          </span>
          <button
            type="button"
            className="btn-top-neutral"
            disabled={rules === 0 && draft.codex === "any"}
            onClick={() => change({ ...EMPTY_EXO_FILTER, footfallPrices: draft.footfallPrices })}
          >
            Show everything
          </button>
        </div>

        <section className="exo-filter__section">
          <h4>Species</h4>
          <Row
            label="List price"
            hint={prices.length ? `Without the first footfall bonus, also where the lists show ×5. The cheapest is ${fmtCrShort(Math.min(...prices))}, the dearest ${fmtCrShort(Math.max(...prices))}.` : undefined}
          >
            <OptionalNumber label="Value from, in million credits" value={draft.minCredits} scale={1e6} onCommit={(v) => change({ minCredits: v })} placeholder="0" />
            to
            <OptionalNumber label="Value to, in million credits" value={draft.maxCredits} scale={1e6} onCommit={(v) => change({ maxCredits: v })} />M CR
          </Row>
          <Row label="New codex entries">
            <Select ariaLabel="New codex entries" value={draft.codex} options={CODEX_OPTIONS} onChange={(codex) => change({ codex })} />
          </Row>
          {draft.codex !== "any" ? (
            <Row label="Counts as new">
              <Select ariaLabel="Counts as new" value={draft.codexKind} options={CODEX_KIND_OPTIONS} onChange={(codexKind) => change({ codexKind })} />
            </Row>
          ) : null}
          <Row label="Chance here" hint="Hides candidates less likely than this.">
            at least
            <OptionalNumber label="Smallest chance, in percent" value={draft.minChance} onCommit={(v) => change({ minChance: v })} placeholder="0" />%
          </Row>
          <Row label="Distance between samples" hint="The metres to walk between two samples of the genus.">
            at most
            <OptionalNumber label="Largest distance between samples, in metres" value={draft.maxSampleDistanceM} onCommit={(v) => change({ maxSampleDistanceM: v })} />m
          </Row>
          <Row label="Rarity" hint="The tier the badge shows: in this region where it is known, else in the galaxy.">
            {RARITY_TIERS.map((t) => {
              const on = !draft.hiddenRarities.includes(t.tier);
              return (
                <button
                  key={t.tier}
                  type="button"
                  className={`exo-filter__tier${on ? " exo-filter__tier--on" : ""}`}
                  style={{ ["--tier" as string]: t.colour }}
                  aria-pressed={on}
                  onClick={() =>
                    change({ hiddenRarities: on ? [...draft.hiddenRarities, t.tier] : draft.hiddenRarities.filter((x) => x !== t.tier) })
                  }
                >
                  {t.label}
                </button>
              );
            })}
          </Row>
          <div className="exo-filter__genera-head">
            <span className="exo-filter__label">Genera</span>
            <button type="button" className="btn-top-neutral" onClick={() => change({ hiddenGenera: [], hiddenSpecies: [] })}>
              All
            </button>
            <button
              type="button"
              className="btn-top-neutral"
              disabled={!genera.length}
              onClick={() => change({ hiddenGenera: genera.map((g) => g.dir), hiddenSpecies: [] })}
            >
              None
            </button>
          </div>
          {genera.length ? (
            <ul className="exo-filter__genera">
              {genera.map((g) => (
                <GenusRow key={g.dir} genus={g} filter={draft} change={change} />
              ))}
            </ul>
          ) : (
            <p className="dim tiny">{failed ? "The species list could not be loaded." : "Loading the species list…"}</p>
          )}
        </section>

        <section className="exo-filter__section">
          <h4>Bodies</h4>
          <Row label="First footfall">
            <Select ariaLabel="First footfall" value={draft.footfall} options={FOOTFALL_OPTIONS} onChange={(footfall) => change({ footfall })} />
          </Row>
          <Row label="Gravity">
            at most
            <OptionalNumber label="Largest gravity, in g" value={draft.maxGravityG} onCommit={(v) => change({ maxGravityG: v })} />g
          </Row>
          <Row label="Distance from arrival">
            at most
            <OptionalNumber label="Largest distance from arrival, in light seconds" value={draft.maxArrivalLs} onCommit={(v) => change({ maxArrivalLs: v })} />
            ls
          </Row>
          <Row label="Temperature">
            <OptionalNumber label="Temperature from, in kelvin" value={draft.minTempK} onCommit={(v) => change({ minTempK: v })} />
            to
            <OptionalNumber label="Temperature to, in kelvin" value={draft.maxTempK} onCommit={(v) => change({ maxTempK: v })} />K
          </Row>
          <Row label="Biological signals">
            at least
            <OptionalNumber label="Fewest biological signals" value={draft.minSignals} onCommit={(v) => change({ minSignals: v })} placeholder="1" />
          </Row>
          <label className="options-toggle">
            <input type="checkbox" checked={draft.hideFinished} onChange={(ev) => change({ hideFinished: ev.target.checked })} />
            <span>Skip bodies where every signal is analysed</span>
          </label>
        </section>

        <section className="exo-filter__section">
          <h4>Prices</h4>
          <label className="options-toggle" title="On the body tabs, in the candidate lists and on the HUD. Without it they show list prices everywhere. The sell range keeps showing what the body would pay.">
            <input type="checkbox" checked={draft.footfallPrices} onChange={(ev) => change({ footfallPrices: ev.target.checked })} />
            <span>Show ×5 prices on bodies with no first footfall yet</span>
          </label>
        </section>
      </div>
    </Dialog>
  );
}
