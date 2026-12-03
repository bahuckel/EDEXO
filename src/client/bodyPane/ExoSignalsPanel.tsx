/**
 * The body pane's Exo-signals card (BodyPane.tsx): one row per genus with what has been done to it, the [CODEX]
 * marks, the signals not named yet, and the DSS breakdown button.
 */
import type { GenusProgressRow } from "@shared/genusProgress";
import { genusProgressTag } from "@shared/genusProgress";
import type { BodyComputed, SpeciesMatch } from "@shared/types";
import { codexFirstTitle, codexMarkTitle } from "../codexMark";
import { FoldPanel } from "../ui/Fold";
import { SnapshotButton } from "../SnapshotButton";
import { genusHintIsDssOrphan } from "../bodyHelpers";
import { GenusTag, genusRowSpecies } from "../BodyGlance";
import { Done, NotDone } from "../ui/glyphs";

/*
  The game's DSS names some genera by one of their species: every Sinuous Tubers body comes back "Roseum Sinuous
  Tubers" and every Anemone "Luteolum Anemone" — the genus's codex name, not what grows there (owner, 2026-10-14:
  Laso GI-J d9-93 A 4 said Roseum after the DSS and was Prasinum on foot; Spansh's Blatteum bodies carry the same
  token). Said on hover, so the label is not taken for the species.
*/
function dssLabelNote(label: string | null | undefined, genus: string): string | undefined {
  const l = (label ?? "").trim();
  if (!l || l.toLowerCase() === genus.trim().toLowerCase() || !l.toLowerCase().includes(genus.trim().toLowerCase().split(" ")[0]!)) return undefined;
  return `The game's scan calls this genus "${l}" on every body: that is its name for the genus, not the species. The species is known once you scan one on foot.`;
}

export function ExoSignalsPanel({
  body,
  genusRows,
  signalCount,
  unnamedSignals,
  codexGenera,
  canOpenJournalScanModal,
  setJournalScanModalOpen,
}: {
  body: BodyComputed;
  genusRows: GenusProgressRow[];
  /** The FSS or DSS signal count, null when the journals have none. */
  signalCount: number | null | undefined;
  /** Signals no genus is named for yet. */
  unnamedSignals: number;
  /** Per genus (lower case): a candidate here that would be a new codex entry. */
  codexGenera: Map<string, SpeciesMatch>;
  canOpenJournalScanModal: boolean;
  setJournalScanModalOpen: (open: boolean) => void;
}) {
  const s = body.state;
  return genusRows.length > 0 || (signalCount ?? 0) > 0 ? (
    <FoldPanel
      foldKey="exo-signals"
      className={`exo-signals-card${body.exoPayoutRange ? " exo-signals-card--wide" : ""}`}
      title="Exo-signals"
      help={
        <>
          <p>
            <strong>One row per genus.</strong> The count is the FSS signal count; the game places
            one genus per signal and never repeats a genus on a body. The genus names arrive with
            a DSS.
          </p>
          <p>
            <strong>Tags</strong> — none: the DSS named it and nothing is scanned yet.{" "}
            <em>[CS]</em>: the ship's composition scanner named the species. <em>[SEEN]</em>:
            sampled on foot but never analysed, and not the plant you are sampling now.{" "}
            <em>[1/3]</em>–<em>[3/3]</em>: the samples taken, live while you sample and kept once
            analysed.
          </p>
          <p>
            A <em>(!)</em> after a genus means the DSS reported it but no candidate species uses
            that genus under the current scan and filters.
          </p>
        </>
      }
      defaultOpen
      summary={
        <>
          {signalCount != null ? `${signalCount} bio` : "? bio"}
          {genusRows.length > 0
            ? ` · ${genusRows.map((r) => `${r.genus}${genusProgressTag(r) ? ` ${genusProgressTag(r)}` : ""}`).join(", ")}`
            : ""}
        </>
      }
      tools={<SnapshotButton what="exo-signals" />}
      aside={
        <button
          type="button"
          className={`facts-dss${s.dssComplete ? " facts-dss--yes" : " facts-dss--no"}`}
          disabled={!canOpenJournalScanModal}
          title={
            canOpenJournalScanModal
              ? "Open merged journal / DSS breakdown for this body (same layout as similarity index)"
              : "Need merged detailed scan rows in loaded journals for breakdown"
          }
          onClick={() => {
            if (canOpenJournalScanModal) setJournalScanModalOpen(true);
          }}
        >
          DSS {s.dssComplete ? <Done /> : <NotDone />}
        </button>
      }
    >
      <div className="genus-progress" role="table" aria-label="Genera on this body">
        {genusRows.map((r) => (
          <div
            key={r.genus}
            className={`genus-progress-row genus-progress-row--${r.status}`}
            role="row"
          >
            <span
              className="genus-progress-genus"
              role="cell"
              title={dssLabelNote(r.hint?.Genus_Localised, r.genus)}
            >
              {r.genus}
              {r.hint && genusHintIsDssOrphan(r.hint, body.dssGenusOrphanHints) ? (
                <span
                  className="dss-genus-orphan-mark"
                  title="DSS lists this genus, but no candidate row matches it — check filters, bacterium toggle, or codex gates."
                >
                  (!)
                </span>
              ) : null}
            </span>
            <span className="genus-progress-species" role="cell">
              {genusRowSpecies(r) || <span className="genus-progress-none">not scanned</span>}
            </span>
            <span className="genus-progress-tag" role="cell">
              <GenusTag row={r} />
              {codexGenera.has(r.genus.trim().toLowerCase()) ? (
                codexGenera.get(r.genus.trim().toLowerCase())!.codexFirst ? (
                  <span
                    className="genus-tag genus-tag--codex genus-tag--codex-first"
                    title={codexFirstTitle(codexGenera.get(r.genus.trim().toLowerCase())!)}
                  >
                    [CODEX FIRST]
                  </span>
                ) : (
                  <span
                    className="genus-tag genus-tag--codex"
                    title={codexMarkTitle(codexGenera.get(r.genus.trim().toLowerCase())!)}
                  >
                    [CODEX]
                  </span>
                )
              ) : null}
            </span>
          </div>
        ))}
        {unnamedSignals > 0 ? (
          <div className="genus-progress-row genus-progress-row--unnamed" role="row">
            <span className="genus-progress-genus" role="cell">
              {unnamedSignals === 1 ? "1 more signal" : `${unnamedSignals} more signals`}
            </span>
            <span className="genus-progress-species" role="cell">
              <span className="genus-progress-none">genus named after a DSS</span>
            </span>
            <span className="genus-progress-tag" role="cell" />
          </div>
        ) : null}
      </div>
    </FoldPanel>
  ) : null;
}
