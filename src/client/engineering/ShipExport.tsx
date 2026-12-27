/**
 * A ship for EDSY, Coriolis, Inara and the other outfitting tools: open it on EDSY or Coriolis, copy EDSY's import link,
 * copy SLEF (the import format of all three) for this ship or the fleet. The server builds them (shared/shipExport.ts):
 * from an owned ship's last Loadout, or from a saved build, which this page sends it (a saved build lives in the page).
 */
import { useEffect, useRef, useState } from "react";
import { buildLoadout } from "@shared/shipExport";
import { copyText } from "../copyText";
import { useShipStatsData, withValues } from "./buildValues";
import type { EngData } from "./engData";
import { parseBuilds } from "./planImport";
import { buildAsShip, type SavedBuild } from "./shipBuilds";

type What = "edsy" | "slef" | "fleet";
interface Texts {
  slef?: string;
  edsyUrl?: string | null;
  ships?: number;
}

const SITES = [
  { site: "edsy", name: "EDSY" },
  { site: "coriolis", name: "Coriolis" },
] as const;

async function reply<T>(r: Response): Promise<T> {
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
  return j;
}

/** `of`: the ship or build in the server's short link; null: not there yet. */
function ExportButtons({ of, texts, fleet, problem }: { of: Record<string, string> | null; texts: (what: What) => Promise<Texts>; fleet?: boolean; problem?: string | null }) {
  const [done, setDone] = useState<{ what: What; ok: boolean; note: string; text?: string } | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // The text to copy by hand comes up selected, once.
  useEffect(() => {
    if (done?.text) boxRef.current?.select();
  }, [done?.text]);
  const copy = async (what: What) => {
    let text: string | null | undefined = null;
    try {
      const j = await texts(what);
      text = what === "edsy" ? j.edsyUrl : j.slef;
      if (!text) throw new Error("Nothing to copy");
      // copyText: the phone reaches the app over plain HTTP, with no Clipboard API there.
      await copyText(text);
      setDone({ what, ok: true, note: what === "fleet" ? `Copied: ${j.ships} ships` : "Copied" });
    } catch (e) {
      // A copy the browser refused (Safari: the copy runs after the fetch, outside the tap) keeps the text, shown below
      // to copy by hand.
      const note = e instanceof Error ? e.message : String(e);
      setDone(text ? { what, ok: false, note: `${note} Copy it from the box:`, text } : { what, ok: false, note });
    }
  };
  const note = problem ? { ok: false, note: problem } : done;
  return (
    <div className="eng-shipexport">
      {SITES.map(({ site, name }) =>
        of ? (
          <a
            key={site}
            className="ui-btn ui-btn--secondary ui-btn--sm"
            href={`/api/engineering/ship-link?${new URLSearchParams({ ...of, ...(site === "edsy" ? {} : { site }) })}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in {name}
          </a>
        ) : (
          <button key={site} type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled>
            Open in {name}
          </button>
        ),
      )}
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" disabled={!of} onClick={() => void copy("edsy")} title="EDSY's import link for this ship">
        Copy EDSY link
      </button>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" disabled={!of} onClick={() => void copy("slef")} title="SLEF: paste into EDSY's, Coriolis's or Inara's import">
        Copy SLEF
      </button>
      {fleet ? (
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void copy("fleet")} title="SLEF of every ship whose modules your journals know">
          SLEF, every ship
        </button>
      ) : null}
      {note ? (
        <span className={`tiny ${note.ok ? "dim" : "eng-shipexport__err"}`} role="status">
          {note.note}
        </span>
      ) : null}
      {done?.text ? (
        <textarea
          className="eng-plan__paste"
          readOnly
          value={done.text}
          aria-label={done.what === "edsy" ? "EDSY link" : "SLEF"}
          ref={boxRef}
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : null}
    </div>
  );
}

/** An owned ship. */
export function ShipExport({ shipId }: { shipId: number }) {
  const texts = async (what: What) => reply<Texts>(await fetch(`/api/engineering/ship-export?${new URLSearchParams({ ship: what === "fleet" ? "all" : String(shipId) })}`));
  return <ExportButtons of={{ ship: String(shipId) }} texts={texts} fleet />;
}

/** The build as it was pasted: saved before 1.4.11 it lacks the power priorities, which its text has. */
async function asPasted(saved: SavedBuild): Promise<SavedBuild> {
  const again = saved.text ? (await parseBuilds(saved.text)).builds[saved.pick] : null;
  return again ? { ...saved, build: { ...again, name: saved.build.name } } : saved;
}

/** A saved build (one component for each: its links are its own). */
export function BuildExport({ data, saved }: { data: EngData; saved: SavedBuild }) {
  const stats = useShipStatsData();
  const [links, setLinks] = useState<(Texts & { id: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { build, ...rest } = await asPasted(saved);
      const loadout = buildLoadout(buildAsShip({ ...rest, build: { ...build, modules: withValues(data, stats, build.modules, build.from === "journal") } }));
      const r = await fetch("/api/engineering/build-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loadout }) });
      const j = await reply<Texts & { id: string }>(r);
      if (!live) return;
      setLinks(j);
      setProblem(null);
    })().catch((e: unknown) => {
      if (live) setProblem(`No links for this build: ${e instanceof Error ? e.message : String(e)}`);
    });
    return () => {
      live = false;
    };
  }, [data, saved, stats]);
  return <ExportButtons of={links ? { build: links.id } : null} texts={async () => links ?? {}} problem={problem} />;
}
