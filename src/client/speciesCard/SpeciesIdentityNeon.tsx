/**
 * The species card's identity block (SpeciesCard.tsx): the name with its marks (rarity, focus, codex, colour,
 * provenance, demotion), the value here on the full card, the notes, the exomastery similarity, Why this chance,
 * and the genus's species split. Moved out of the card unchanged (1.4.4 §4).
 */
import type { BodyComputed } from "@shared/types";
import type { FootfallCertainty } from "@shared/footfallValue";
import { fmtCrShort } from "@shared/format";
import { Flag } from "lucide-react";
import { achievementMarkTitle, codexFirstTitle, codexMarkTitle, rareColourOf, rareColourTitle } from "../codexMark";
import { matchHasDetail, type MatchDetail } from "../useMatchDetail";
import { WhyChanceStrip } from "../WhyChanceStrip";
import { ChanceWhyList } from "../ChanceWhyList";
import { EXO_PRESENCE_HELP, EXO_CODEX_VS_EXO_PROFILE_HELP } from "../speciesMatchHelpers";
import { GenusSpeciesOdds, SpeciesProvenanceBadge } from "../SpeciesCardBits";
import { RarityGem } from "../RarityGem";
import { Tooltip } from "../ui/Tooltip";
import { SpeciesExomasterySimilarityContent } from "../SpeciesCardParts";
import { Disclosure } from "../ui/glyphs";

type Match = BodyComputed["matches"][0];

export function SpeciesIdentityNeon({
  m,
  compact,
  footfall,
  priceTitle,
  priceMult,
  priceTag,
  genusDisplay,
  epithetDisplay,
  morphColorRaw,
  morphColorDisplay,
  colourCause,
  demotedBy,
  demotedFields,
  identityNote,
  whyOpen,
  setWhyOpen,
  setExoDetailOpen,
  lazyDetail,
  genusOdds,
}: {
  m: Match;
  compact: boolean;
  footfall: FootfallCertainty;
  priceTitle: string;
  priceMult: 1 | 5;
  priceTag: string;
  genusDisplay: string;
  epithetDisplay: string;
  morphColorRaw: string;
  morphColorDisplay: string;
  colourCause: string | null;
  demotedBy: NonNullable<Match["unlikelyReasons"]>;
  demotedFields: string[];
  identityNote: string;
  whyOpen: boolean;
  setWhyOpen: (next: (v: boolean) => boolean) => void;
  setExoDetailOpen: (open: boolean) => void;
  lazyDetail: { data: MatchDetail | null; error: string | null };
  genusOdds: { items: BodyComputed["matches"]; confirmed: boolean } | null;
}) {
  const e = m.entry;
  return (
    <div
      className={`species-identity-neon${m.organicAnalysisComplete ? " species-identity-neon--complete" : ""}`}
      aria-label="Genus, species, and typical value"
    >
      <div className="species-identity-neon-inner">
        {/* The rarity gem sits where the "analysed" tick was (owner, 2026-09-27); the green frame still says analysed. */}
        <RarityGem rarity={e.rarity} regional={m.regionRarity} className="rarity-gem--card" />
        {genusDisplay ? (
          <>
            <span className="species-identity-genus">{genusDisplay}</span>{" "}
          </>
        ) : null}
        <span className="species-identity-epithet">{epithetDisplay}</span>
        {m.collectionFocus ? (
          <span
            className="species-focus-mark"
            title={
              `Worth sampling. The corpus has ${m.collectionFocusNote?.corpusBodies ?? 0} bodies for this species ` +
              `and you have confirmed it on ${m.collectionFocusNote?.ownScans ?? 0}, so one more here teaches the ` +
              `predictor more than its payout suggests. The mark clears once there are enough.`
            }
            aria-label="Worth sampling: thin data for this species"
          >
            ⌖
          </span>
        ) : null}
        {m.codexNew && m.codexFirst ? (
          <span
            className="species-codex-mark species-codex-mark--first"
            title={codexFirstTitle(m)}
            aria-label="Nobody has logged it in this region yet"
          >
            [CODEX FIRST]
          </span>
        ) : null}
        {rareColourOf(m).length ? (
          <span
            className="species-codex-mark species-codex-mark--rare"
            title={rareColourTitle(m)}
            aria-label="A colour logged in few systems galaxy-wide"
          >
            [RARE]
          </span>
        ) : null}
        {m.lowChanceWhy ? (
          <Tooltip text={m.lowChanceWhy}>
            <span className="species-codex-mark species-codex-mark--why" aria-label={m.lowChanceWhy}>
              [?]
            </span>
          </Tooltip>
        ) : null}
        {m.codexNew && m.codexFirst ? null : m.codexNew ? (
          <Tooltip text={codexMarkTitle(m)}>
            <span
              className="species-codex-mark"
              aria-label="New codex entry for this region"
            >
              [CODEX]
            </span>
          </Tooltip>
        ) : m.notInCodex ? (
          <Tooltip text="No codex entry for this species in your journals — you have never logged one. The first sample of a species is worth more than the ones after it, and this is the page that is still blank.">
            <span
              className="species-codex-new"
              aria-label="Not yet in your codex"
            >
              new to you
            </span>
          </Tooltip>
        ) : null}
        {m.achievementAdvance ? (
          <Tooltip text={achievementMarkTitle(m.achievementAdvance)}>
            <span
              className="species-ach-mark"
              aria-label="Advances the tracked achievement"
            >
              ★
            </span>
          </Tooltip>
        ) : null}
        {m.entry.predictionUnsupported ? (
          <Tooltip text={`${m.entry.predictionUnsupported.reason}. A body scan cannot answer that, so this species is listed as possible rather than predicted — nothing here says it is likely to be present.`}>
            <span className="species-not-predicted">
              {" "}
              not predicted
            </span>
          </Tooltip>
        ) : null}
        {morphColorRaw ? (
          <span
            className={
              morphColorRaw === "(unknown)"
                ? "species-identity-morph-colour species-identity-morph-colour--unknown"
                : "species-identity-morph-colour"
            }
          >
            {" "}
            - {morphColorDisplay}
            {colourCause ? (
              <span className="colour-cause" title={`Decided by ${colourCause} on this body`}>
                {" "}
                [{colourCause}]
              </span>
            ) : null}
          </span>
        ) : null}
        {/* After the colour, so the name reads whole: "Fungoida Stabitis - Green (you scanned it)" (owner, 2026-11-04). */}
        <SpeciesProvenanceBadge p={m.provenance} />
        {m.colourMismatchPredicted ? (
          <span
            className="species-colour-miss"
            title={`Logged ${m.confirmedColour}, predicted ${m.colourMismatchPredicted} — recorded in the miss log (edexo-outliers.jsonl).`}
          >
            {" "}
            <Flag className="species-colour-miss__ico" aria-hidden="true" />
          </span>
        ) : null}
        {m.unlikely ? (
          <span className="species-demoted-badge" title={demotedBy.map((r) => r.detail).join("\n\n")}>
            {" "}
            unlikely · {demotedFields.join(", ")}
          </span>
        ) : null}
        {compact ? null : (
          <>
            <span className="species-identity-sep"> · </span>
            <span className="species-identity-value-label">Value here:</span>{" "}
            {m.priceCredits != null ? (
              <span
                className={`species-identity-value-amount${footfall === "unwalked" ? " is-unwalked" : ""}`}
                title={priceTitle}
              >
                {fmtCrShort(m.priceCredits * priceMult)} CR
                <span className={`price-tag price-tag--${footfall}`}>{priceTag}</span>
              </span>
            ) : (
              <span className="dim">—</span>
            )}
          </>
        )}
      </div>
      {identityNote ? (
        <div className="species-identity-sub species-identity-sub--note">{identityNote}</div>
      ) : null}
      {m.unlikely && demotedBy.length > 0 ? (
        <div className="species-identity-sub species-identity-sub--demoted">
          {demotedBy.map((r) => r.detail).join(" ")}
        </div>
      ) : null}

      {m.exomasteryProfilePresent ? (
        matchHasDetail(m) ? (
          <button
            type="button"
            className="species-similarity-index species-similarity-index--clickable"
            onClick={() => setExoDetailOpen(true)}
            title={EXO_PRESENCE_HELP}
          >
            <SpeciesExomasterySimilarityContent m={m} />
          </button>
        ) : (
          <div
            className="species-similarity-index species-similarity-index--static"
            title={`${EXO_PRESENCE_HELP} Profile loaded; field breakdown empty.`}
          >
            <SpeciesExomasterySimilarityContent m={m} />
          </div>
        )
      ) : (
        <div
          className="species-similarity-index species-similarity-index--codex-hint"
          title={EXO_CODEX_VS_EXO_PROFILE_HELP}
        >
          <p className="species-similarity-index-codex-hint-text">{EXO_CODEX_VS_EXO_PROFILE_HELP}</p>
        </div>
      )}
      {(m.exomasteryProfilePresent && matchHasDetail(m)) || m.chanceWhy?.length ? (
        <button
          type="button"
          className="why-chance__toggle"
          aria-expanded={whyOpen}
          onClick={() => setWhyOpen((v) => !v)}
          title="Where this species has been found for temperature, gravity and pressure, and where this body sits"
        >
          <Disclosure open={whyOpen} /> Why this chance
        </button>
      ) : null}
      {/* The facts behind the number first (plan 1.7), then where the species has been found. */}
      {whyOpen ? <ChanceWhyList m={m} /> : null}
      {whyOpen && m.exomasteryProfilePresent && matchHasDetail(m) ? (
        <WhyChanceStrip detail={lazyDetail.data?.detail ?? null} loading={!lazyDetail.error} />
      ) : null}
      {genusOdds ? <GenusSpeciesOdds items={genusOdds.items} confirmed={genusOdds.confirmed} inCard /> : null}
    </div>
  );
}
