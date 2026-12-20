/* ============================================================== Cockpit cards ============== */
/*
  EDEXO's own cards in place of the game's (owner 2026-12-20: "Totally different cards, removed the in-game cards that
  are not the bottom radar and ship + shield ones. Create new ones with the information from the original cards.
  Custom branding ... for each brand of ship. Unique."). Four cards, each placed in the cockpit through a HUD slot of
  its own (the d3d11 tab): Navigation (the game's nav panel), Ship (fuel, pips, fire group, the status lights), Comms,
  Info (the clock, the ship's name, the INFO log; its newest line stands out for a few seconds, as the game's
  notifications do). The look is the ship maker's (shared/shipMakers.ts), EDEXO's own design; data:
  shared/cockpitCards.ts. They show only while an interior is chosen (with "Game's own" the game keeps its cards).
*/
import type { CSSProperties, ReactNode } from "react";
import type { CockpitCardsDTO, CockpitLine } from "../../../shared/cockpitCards";
import { MAKERS, type MakerId, type MakerTheme } from "../../../shared/shipMakers";
import type { HudSnapshot } from "../types";
import type { HudSection } from "../parts";

export const cards = (d: HudSnapshot): CockpitCardsDTO | null => d.cockpitCards ?? null;
export const maker = (c: CockpitCardsDTO | null): MakerTheme | null =>
  c && c.interior !== "game" && c.interior in MAKERS ? MAKERS[c.interior as MakerId] : null;
export const on = (d: HudSnapshot) => maker(cards(d)) != null;

/** Zorgon Peterson's mark: EDEXO's own drawing (a Z cut by a speed line inside a chamfered plate), not the game's logo. */
function ZpEmblem() {
  return (
    <svg className="cc-emblem" viewBox="0 0 40 28" aria-hidden="true">
      <path d="M6 1 H39 V21 L33 27 H1 V7 Z" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10 8 H28 L13 20 H30" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="miter" />
      <path d="M5 14 H35" stroke="currentColor" strokeWidth="0.9" opacity="0.55" />
    </svg>
  );
}

const EMBLEM: Record<MakerId, () => ReactNode> = { zorgon: ZpEmblem };

export function Card({ m, title, right, children, kind }: { m: MakerTheme; title: string; right?: ReactNode; children: ReactNode; kind: string }) {
  const style = { "--cc-accent": m.accent, "--cc-ink": m.ink, "--cc-dim": m.dim, "--cc-plate": m.plate } as CSSProperties;
  const Emblem = EMBLEM[m.id];
  return (
    <div className={`cc-card cc--${m.id} cc-card--${kind}`} style={style}>
      <div className="cc-head">
        <Emblem />
        <span className="cc-brand">{m.name.toUpperCase()}</span>
        <span className="cc-title">{title}</span>
        {right != null ? <span className="cc-right">{right}</span> : null}
      </div>
      <div className="cc-body">{children}</div>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string | null | undefined }) =>
  v ? (
    <div className="cc-row">
      <span className="cc-k">{k}</span>
      <span className="cc-v">{v}</span>
    </div>
  ) : null;

const hhmm = (iso: string) => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : t.toISOString().slice(11, 16);
};

/* ---- Navigation ---- */
function Nav({ d }: { d: HudSnapshot }) {
  const c = cards(d)!;
  const m = maker(c)!;
  const s = c.system;
  return (
    <Card m={m} title="NAVIGATION" kind="nav">
      <div className="cc-big">{s?.name ?? "—"}</div>
      <Row k="Security" v={s?.security} />
      <Row k="Allegiance" v={s?.allegiance} />
      <Row k="Government" v={s?.government} />
      <Row k="Faction" v={s?.faction} />
      <Row k="Economy" v={s?.economy} />
      <Row k="Near" v={c.status?.bodyName} />
      <Row k="Legal" v={c.status?.legal && c.status.legal !== "Clean" ? c.status.legal : null} />
    </Card>
  );
}

/* ---- Comms ---- */
/** A line with no sender (the game's own: "Entered Channel ..."): its channel instead. */
const CHANNEL: Record<string, string> = {
  npc: "SYSTEM",
  starsystem: "SYSTEM",
  local: "LOCAL",
  wing: "WING",
  player: "DIRECT",
  squadron: "SQUADRON",
  voicechat: "VOICE",
};
function Comms({ d }: { d: HudSnapshot }) {
  const c = cards(d)!;
  const m = maker(c)!;
  const list = c.comms.slice(0, 6);
  return (
    <Card m={m} title="COMMS" kind="comms">
      {list.length ? (
        <ul className="cc-log">
          {list.map((l, i) => (
            <li key={l.at + i} className={`cc-ch--${l.channel || "npc"}`}>
              <span className="cc-time">{hhmm(l.at)}</span>
              <span className="cc-from">{l.from || CHANNEL[l.channel ?? ""] || ""}</span>
              <span className="cc-text">{l.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="cc-empty">No messages.</p>
      )}
    </Card>
  );
}

/* ---- Info ---- */
const NEW_MS = 10_000;

function Info({ d }: { d: HudSnapshot }) {
  const c = cards(d)!;
  const m = maker(c)!;
  const now = Date.now();
  const clock = new Date(now).toISOString().slice(11, 19);
  const list: CockpitLine[] = c.info.slice(0, 6);
  return (
    <Card m={m} title={c.shipName ? c.shipName.toUpperCase() : "INFO"} right={clock} kind="info">
      {list.length ? (
        <ul className="cc-log">
          {list.map((l, i) => {
            const fresh = i === 0 && now - Date.parse(l.at) < NEW_MS;
            return (
              <li key={l.at + i} className={(l.warn ? "is-warn" : "") + (fresh ? " is-new" : "")}>
                <span className="cc-time">{hhmm(l.at)}</span>
                <span className="cc-text">{l.text}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cc-empty">Nothing yet.</p>
      )}
    </Card>
  );
}

export const card = (title: string, render: (d: HudSnapshot) => ReactNode, extraKeys: (keyof HudSnapshot)[] = []): HudSection => ({
  keys: ["cockpitCards", ...extraKeys],
  title,
  relevant: on,
  state: () => null,
  initial: () => null,
  render: (d) => (on(d) ? render(d) : null),
});

export const navcard = card("Navigation card", (d) => <Nav d={d} />);
export const commscard = card("Comms card", (d) => <Comms d={d} />);
// The clock: drawn again each second while the cards are on.
export const infocard: HudSection = { ...card("Info card", (d) => <Info d={d} />), ticks: on };
