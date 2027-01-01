/** The side panel's part of a boxel preview (galaxyMap/useBoxelPreview.ts): its counts and stars, and one system of it. */
import type { BoxelPreviewDTO, BoxelPreviewSystemDTO } from "@shared/dto/boxelPreview";
import { fmtPct } from "@shared/format";
import type { ReactNode } from "react";
import { lookupSourceName } from "@shared/lookupSource";
import { catalogueStarsTitle } from "../boxel/catalogueStars";
import { starTypeLabel, starTypeShort } from "@shared/starTypeNames";
import { SystemBookmarkButton } from "../BookmarkButton";
import { CopySystemButton } from "../CopySystemButton";
import { boxelPoint } from "./pointLookup";
import { BOXEL_COLOURS, type BoxelPreviewState } from "../galaxyMap/useBoxelPreview";

const STARS_SHOWN = 8;
const css = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;
/** What a system of the preview is, in words (the hover card too). */
export const BOXEL_STATE: Record<BoxelPreviewSystemDTO["state"], string> = {
  visited: "visited",
  known: "known, not visited",
  predicted: "predicted: nobody recorded it",
};

/** A main star in the tally's words: its type, whatever its subtype, and a prediction without its odds. */
export function starWord(star: string): string {
  const s = star.replace(/\?.*$/, "").trim();
  if (s === "N / BH") return "neutron star or black hole";
  if (/^(WD|D[A-Z]*)$/.test(s)) return "white dwarf";
  if (/^(WR.*|W[A-Z]*)$/.test(s)) return "Wolf-Rayet";
  if (/^(C[A-Za-z]*|C\/S|S|MS)$/.test(s)) return "carbon";
  return { N: "neutron star", BH: "black hole", H: "black hole", TTS: "T Tauri", AeBe: "Herbig Ae/Be", small: "small star" }[s] ?? starTypeShort(s);
}

/** "34 F, 12 G, 3 neutron star": the main stars of the systems, the most frequent first. */
export function starTally(systems: readonly BoxelPreviewSystemDTO[]): string {
  const by = new Map<string, number>();
  for (const s of systems) if (s.star) by.set(starWord(s.star), (by.get(starWord(s.star)) ?? 0) + 1);
  const all = [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return all.slice(0, STARS_SHOWN).map(([k, v]) => `${v.toLocaleString("en-US")} ${k}`).join(", ") + (all.length > STARS_SHOWN ? " …" : "");
}

/** One system of the shown boxel: its number's place and star, as recorded or as predicted. */
export function BoxelSystemCard({ boxel, id, more }: { boxel: BoxelPreviewDTO; id: string; more?: ReactNode }) {
  const s = boxelPoint(boxel, id);
  if (!s) return null;
  const name = `${boxel.prefix}${s.n}`;
  return (
    <div>
      <h2 className="g3d-panel__name">
        {name} <CopySystemButton system={name} />
      </h2>
      <p className="g3d-panel__bm">
        <SystemBookmarkButton system={name} systemAddress={null} pos={{ x: s.x, y: s.y, z: s.z }} />
      </p>
      <p className="g3d-panel__meta">
        {BOXEL_STATE[s.state]}
        {s.star ? ` · main star ${s.starPredicted ? `≈ ${s.star} (predicted)` : starTypeLabel(s.star)}` : ""}
        {s.placed ? " · its place is worked out from its address" : ""}
      </p>
      {more}
    </div>
  );
}

export function BoxelSection({ boxel }: { boxel: BoxelPreviewState }) {
  if (!boxel.prefix) return null;
  const d = boxel.data;
  const known = d?.systems.filter((s) => s.state !== "predicted") ?? [];
  const stars = { known: starTally(known.filter((s) => !s.starPredicted)), predicted: starTally(d?.systems.filter((s) => s.starPredicted) ?? []) };
  return (
    <section className="g3d-boxel" aria-label="Boxel preview" data-testid="g3d-boxel">
      <h3 className="g3d-panel__sub">Boxel {boxel.prefix.replace(/-$/, "")}</h3>
      {boxel.error ? <p className="g3d-error">Could not load this boxel.</p> : null}
      {!d && !boxel.error ? <p className="g3d-panel__note">Working out its systems…</p> : null}
      {d ? (
        <>
          <ul className="g3d-boxel__counts">
            {(["visited", "known", "predicted"] as const).map((k) => (
              <li key={k}>
                <i style={{ background: css(BOXEL_COLOURS[k]) }} /> <b>{d[k].toLocaleString("en-US")}</b> {k === "known" ? "known" : k}
              </li>
            ))}
          </ul>
          <p className="g3d-panel__meta">
            Numbers 0 to {d.end.toLocaleString("en-US")}, mass code {d.massCode}, {d.cubeLy.toLocaleString("en-US")} ly across
            {d.unplaced ? ` · ${d.unplaced.toLocaleString("en-US")} without a known place, not drawn` : ""}
            {d.catalogue ? <span title={catalogueStarsTitle(d.catalogue)}> · {d.catalogue.toLocaleString("en-US")} {d.catalogue === 1 ? "catalogue star" : "catalogue stars"} left out</span> : null}
          </p>
          {stars.known ? <p className="g3d-panel__meta">Main stars recorded: {stars.known}</p> : null}
          {stars.predicted ? <p className="g3d-panel__meta">Main stars predicted: {stars.predicted}</p> : null}
          {d.exact != null && d.predicted ? (
            <p className="g3d-panel__note" title="Measured on systems whose place is recorded">
              A predicted place is exact in {fmtPct(d.exact * 100)} of cases.
            </p>
          ) : null}
          <p className="g3d-panel__note">
            {d.lookup.state === "queued" || d.lookup.state === "running"
              ? "Looking up which systems are known; more may appear."
              : d.lookup.state === "done"
                ? `Known systems from your journals, the galaxy index and ${d.lookup.source === "edsm" ? "EDSM" : lookupSourceName(d.lookup.source)}.`
                : "Known systems from your journals and the galaxy index only: the look-up could not be read."}
          </p>
        </>
      ) : null}
    </section>
  );
}
