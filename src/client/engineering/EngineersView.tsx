/**
 * The engineers (Nimblor via the owner, 2026-12-19; owner: no links, keep it local): By module (each ship engineer with the modules they work on
 * and the top grade, a filter by kind of module) and Unlocks (how each one is found, invited and unlocked, in the order
 * the game reveals them; engineerAccess.ts). Both with the commander's standing and the distance from where they are,
 * and a search by engineer, base, system, module or blueprint (owner 2026-12-20: "Module and name search for
 * engineers"); a module line whose blueprint charges Merc Coin says so ("Marsha Hicks shows up ... but not Merc Coin").
 */
import { useMemo, useState } from "react";
import { CopySystemButton } from "../CopySystemButton";
import { usePersistedState } from "../usePersistedState";
import { MERC_WIP, distanceLy, fmtLy, type EngData, type EngReply } from "./engData";
import { Ingredients, UnlockBadge } from "./EngParts";
import { ENGINEER_ACCESS, revealOrder } from "./engineerAccess";
import { engineerMatches, mercBlueprints, mercText, moduleTypeMatches, needleOf, textMatches, type MercBlueprint } from "./engSearch";

type Mode = "modules" | "unlocks";
const isMode = (v: unknown): v is Mode => v === "modules" || v === "unlocks";

/** Kinds of module for the filter, by module type key (engineering.json `moduleTypes`). */
export const MODULE_KINDS: readonly { key: string; name: string; types: readonly string[] }[] = [
  { key: "drive", name: "FSD and thrusters", types: ["cfsd", "cfsdo", "ct", "ifsdi", "ifsdb"] },
  { key: "power", name: "Power plant and distributor", types: ["cpp", "cpd"] },
  { key: "shield", name: "Shields", types: ["isg", "usb", "iscb", "isrp"] },
  { key: "armour", name: "Armour and reinforcement", types: ["cbh", "ihrp", "imrp"] },
  { key: "scan", name: "Sensors and scanners", types: ["cs", "iss", "ukws", "ucs", "ufsws"] },
  { key: "defence", name: "Countermeasures", types: ["ucl", "uec", "uhsl", "upd"] },
  { key: "thermal", name: "Lasers", types: ["hpl", "hul", "hel"] },
  { key: "kinetic", name: "Kinetic weapons", types: ["hc", "hmc", "hfc", "hrg"] },
  { key: "explosive", name: "Missiles, torpedoes, mines", types: ["hmr", "htp", "hm"] },
  { key: "special", name: "Plasma and experimental", types: ["hpa", "hex", "hexgg", "hexgp", "hexgs", "hexxm", "hexxc"] },
  { key: "mining", name: "Mining", types: ["hmtl"] },
  { key: "limpet", name: "Limpet controllers", types: ["iclc", "iftlc", "ihblc", "iplc"] },
  { key: "other", name: "Other internals", types: ["cls", "iafmu", "icr", "ifs", "ir"] },
];

interface Standing {
  progress: string | null;
  rank: number | null;
  distance: number | null;
}

function standingOf(data: EngData, reply: EngReply, name: string): Standing {
  const s = Object.values(reply.state.engineers ?? {}).find((x) => x.name === name);
  return { progress: s?.progress ?? null, rank: s?.rank ?? null, distance: distanceLy(reply.position ?? null, data.engineers[name]?.coords ?? null) };
}

export interface EngineerModule {
  mtype: string;
  name: string;
  grade: number;
  /** The blueprints of this type the engineer rolls that charge Merc Coin a roll (engSearch.mercBlueprints). */
  merc: MercBlueprint[];
}

/** Each ship engineer's module types with the top grade over the type's blueprints. */
export function engineerModules(data: EngData): Map<string, EngineerModule[]> {
  const out = new Map<string, EngineerModule[]>();
  for (const [mtype, t] of Object.entries(data.moduleTypes)) {
    const best = new Map<string, number>();
    for (const byName of Object.values(t.engineers ?? {})) for (const [eng, g] of Object.entries(byName)) best.set(eng, Math.max(best.get(eng) ?? 0, g));
    for (const [eng, grade] of best) {
      if (!data.engineers[eng] || data.engineers[eng].onFoot) continue;
      const list = out.get(eng) ?? [];
      list.push({ mtype, name: t.name, grade, merc: mercBlueprints(data, mtype, eng) });
      out.set(eng, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => b.grade - a.grade || a.name.localeCompare(b.name));
  return out;
}

/** A module line matches the search: its type (name, short names, blueprints), or "merc" on a Merc Coin line. */
const lineMatches = (data: EngData, m: EngineerModule, needle: string) => moduleTypeMatches(data, m.mtype, needle) || (m.merc.length > 0 && textMatches("merc coin", needle));

export function EngineersView({ data, reply }: { data: EngData; reply: EngReply }) {
  const [mode, setMode] = usePersistedState<Mode>("engineering.engineersMode", "modules", isMode);
  const [q, setQ] = useState("");
  return (
    <div className="eng-engineers">
      <div className="eng-subbar eng-engineers__bar">
        <div className="eng-subbar__group" role="radiogroup" aria-label="What to show">
          {(
            [
              ["modules", "By module"],
              ["unlocks", "Unlocks"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} className={`fdb-chip${mode === k ? " fdb-chip--on" : ""}`} onClick={() => setMode(k)}>
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          className="eng-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search: name, system, fsd, scoop, merc…"
          aria-label="Search engineers by name, base, system, module or blueprint"
          title="An engineer's name, base or system, or a module (fsd, fuel scoop, shield…) or a blueprint (overcharged, scoop rate…). “merc” finds the blueprints that charge Merc Coin."
        />
      </div>
      {mode === "modules" ? <ByModule data={data} reply={reply} q={q} /> : <Unlocks data={data} reply={reply} q={q} />}
    </div>
  );
}

function NoMatch({ q }: { q: string }) {
  return <p className="dim tiny">No engineer, module or blueprint matches “{q.trim()}”.</p>;
}

function EngHead({ data, name, st }: { data: EngData; name: string; st: Standing }) {
  const e = data.engineers[name];
  const permit = ENGINEER_ACCESS[name]?.permit;
  return (
    <header className="eng-engcard__head">
      <strong className="eng-engcard__name">{name}</strong>
      <UnlockBadge progress={st.progress} rank={st.rank} />
      <span className="eng-engcard__where dim tiny">
        {e?.base}
        {e?.system ? (
          <>
            {" "}
            | {e.system}
            {permit ? <span title="The system needs a permit"> (permit)</span> : null} <CopySystemButton system={e.system} />
          </>
        ) : null}
        {st.distance != null ? ` · ${fmtLy(st.distance)}` : ""}
      </span>
    </header>
  );
}

function ByModule({ data, reply, q }: { data: EngData; reply: EngReply; q: string }) {
  const mods = useMemo(() => engineerModules(data), [data]);
  const [kind, setKind] = usePersistedState<string>("engineering.engineersKind", "all", (v): v is string => typeof v === "string");
  const k = MODULE_KINDS.find((x) => x.key === kind) ?? null;
  const needle = needleOf(q);
  const rows = useMemo(() => {
    const all = [...mods.entries()].map(([name, list]) => {
      const ofKind = k ? list.filter((m) => k.types.includes(m.mtype)) : list;
      // The engineer's own name, base or system: all their modules (of the kind); else the modules that match.
      const byModule = !!needle && !engineerMatches(data, name, needle);
      return { name, list: byModule ? ofKind.filter((m) => lineMatches(data, m, needle)) : ofKind, byModule, st: standingOf(data, reply, name) };
    });
    const shown = all.filter((r) => r.list.length);
    // A kind picked or a module searched: the highest grade first, then the ones unlocked, then the nearest (as a
    // module's engineers are).
    return k || shown.some((r) => r.byModule)
      ? shown.sort(
          (a, b) =>
            b.list[0]!.grade - a.list[0]!.grade ||
            Number(b.st.progress === "Unlocked") - Number(a.st.progress === "Unlocked") ||
            (a.st.distance ?? 1e12) - (b.st.distance ?? 1e12) ||
            a.name.localeCompare(b.name),
        )
      : shown.sort((a, b) => a.name.localeCompare(b.name));
  }, [mods, k, needle, data, reply]);
  return (
    <>
      <div className="eng-subbar eng-subbar--tight eng-kinds" role="radiogroup" aria-label="Kind of module">
        {[{ key: "all", name: "All" }, ...MODULE_KINDS].map((x) => (
          <button
            key={x.key}
            type="button"
            role="radio"
            aria-checked={(k?.key ?? "all") === x.key}
            className={`fdb-chip${(k?.key ?? "all") === x.key ? " fdb-chip--on" : ""}`}
            onClick={() => setKind(x.key)}
          >
            {x.name}
          </button>
        ))}
      </div>
      <p className="dim tiny">
        Ship engineers and the top grade they roll on each kind of module (the best of its blueprints; a module&apos;s own page names the blueprints). On-foot engineers are under On foot.
      </p>
      <div className="eng-engcards">
        {rows.map((r) => (
          <section key={r.name} className={`eng-engcard${r.st.progress === "Unlocked" ? " is-unlocked" : ""}`}>
            <EngHead data={data} name={r.name} st={r.st} />
            <ul className="eng-engcard__mods">
              {r.list.map((m) => (
                <li key={m.mtype}>
                  <span className={`eng-engcard__grade g${m.grade}`}>G{m.grade}</span> {m.name}
                  {m.merc.length ? (
                    <span className="eng-badge is-merc" title={mercText(m.merc)}>
                      {m.merc.every((x) => x.wip) ? MERC_WIP : "Merc Coin"}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {!rows.length && needle ? <NoMatch q={q} /> : null}
    </>
  );
}

function Unlocks({ data, reply, q }: { data: EngData; reply: EngReply; q: string }) {
  const [side, setSide] = usePersistedState<"ship" | "foot">("engineering.unlocksSide", "ship", (v): v is "ship" | "foot" => v === "ship" || v === "foot");
  const [open, setOpen] = useState(false);
  const mods = useMemo(() => engineerModules(data), [data]);
  const needle = needleOf(q);
  const names = useMemo(() => revealOrder(Object.keys(data.engineers).filter((n) => data.engineers[n]!.onFoot === (side === "foot"))), [data, side]);
  // By name, base or system; a ship engineer also by a module they work on.
  const found = (name: string) => engineerMatches(data, name, needle) || (mods.get(name) ?? []).some((m) => lineMatches(data, m, needle));
  const rows = names
    .filter((name) => found(name))
    .map((name) => ({ name, st: standingOf(data, reply, name) }))
    .filter((r) => !open || r.st.progress !== "Unlocked");
  return (
    <>
      <div className="eng-subbar eng-subbar--tight" role="radiogroup" aria-label="Which engineers">
        {(
          [
            ["ship", "Ship engineers"],
            ["foot", "On foot"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={side === k} className={`fdb-chip${side === k ? " fdb-chip--on" : ""}`} onClick={() => setSide(k)}>
            {label}
          </button>
        ))}
        <label className="eng-check tiny">
          <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Only the ones not unlocked
        </label>
      </div>
      <p className="dim tiny">
        {side === "ship"
          ? "In the order the game reveals them: an engineer tells you of the next ones at rank 3-4 with them. Then the invitation, then the unlock, handed in at their base."
          : "On foot: the unlock is a deed; an engineer who names the next one wants a gift of items for the referral."}
      </p>
      <div className="eng-engcards eng-engcards--unlocks">
        {rows.map(({ name, st }) => {
          const a = ENGINEER_ACCESS[name];
          const u = data.engineerUnlocks[name];
          const items = u ? Object.fromEntries(Object.entries(u.ingredients).filter(([, n]) => n > 0)) : {};
          // Ship engineers' items are the unlock; on foot, the data's items mix in the referral gifts the notes name.
          const showItems = side === "ship" && Object.keys(items).length > 0;
          return (
            <section key={name} className={`eng-engcard${st.progress === "Unlocked" ? " is-unlocked" : ""}`}>
              <EngHead data={data} name={name} st={st} />
              <dl className="eng-engcard__steps">
                <dt>Found</dt>
                <dd>{!a ? "Not known." : a.from.length ? `From ${a.from.join(", ")}.` : "Known from the start."}</dd>
                {a?.invite ? (
                  <>
                    <dt>Invitation</dt>
                    <dd>{a.invite}</dd>
                  </>
                ) : null}
                <dt>Unlock</dt>
                <dd>
                  {showItems ? <Ingredients data={data} reply={reply} need={items} /> : null}
                  {a?.unlock ? <span>{a.unlock}</span> : !showItems ? <span className="dim">{u?.note ?? "Not known."}</span> : null}
                </dd>
                {a?.referral ? (
                  <>
                    <dt>Referral</dt>
                    <dd>{a.referral}</dd>
                  </>
                ) : null}
              </dl>
            </section>
          );
        })}
      </div>
      {!rows.length ? needle ? <NoMatch q={q} /> : <p className="dim tiny">Every one of them is unlocked.</p> : null}
    </>
  );
}
