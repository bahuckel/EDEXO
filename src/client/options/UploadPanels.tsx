/**
 * What each online service is, what goes to it and under whose name, in the words of Options › Online data, and the
 * line on what this session sent.
 */
import type { ReactNode } from "react";

const n = (v: number) => v.toLocaleString("en-US");

export interface SendTally {
  sent: number;
  failed: number;
  pending?: number;
}

/** "This session: 12 sent, 1 not accepted, 3 waiting to be sent."; null before anything went. */
export function sendTally(s: SendTally): string | null {
  const pending = s.pending ?? 0;
  if (s.sent + s.failed + pending === 0) return null;
  return `This session: ${n(s.sent)} sent${s.failed > 0 ? `, ${n(s.failed)} not accepted` : ""}${pending > 0 ? `, ${n(pending)} waiting to be sent` : ""}.`;
}

export type OnlineServiceId = "edexo-api" | "spansh" | "edsm" | "inara" | "eddn" | "canonn";

export interface OnlineServiceText {
  id: OnlineServiceId;
  name: string;
  /** Always in view: what it is, and what becomes of the commander's name, so it is known before Send is ticked. */
  line: ReactNode;
  /** Behind the row's arrow. */
  more: ReactNode;
}

const ONLY_LIVE = (
  <p>
    <strong>Only live events.</strong> Ticking Send never uploads your existing journals; it starts from the next thing
    you do in game.
  </p>
);

export const ONLINE_SERVICES: readonly OnlineServiceText[] = [
  {
    id: "edexo-api",
    name: "EDEXO-API",
    line: (
      <>
        EDEXO&rsquo;s own galaxy service. <strong>Your CMDR name is not sent.</strong>
      </>
    ),
    more: (
      <>
        <p>
          <strong>Receive</strong> — asked first for systems, bodies, names, boxels and your route; what players send
          keeps it current, so every commander&rsquo;s predictions get better.
        </p>
        <p>
          <strong>Send</strong> — jumps, body scans, surface and FSS signals, discovery scans, organic scans and codex
          entries, your plotted route, and the market of a station when you open it: the messages EDDN gets, without the
          ones EDEXO-API does not use, under a random install code. With the gas giant scanner on (launcher,
          Settings → Game) also each gas giant it has read, once: its scan, the seven colours the game paints it in,
          and whether it is green, those read before included. EDDN does not get these.
        </p>
        {ONLY_LIVE}
      </>
    ),
  },
  {
    id: "spansh",
    name: "Spansh",
    line: "A copy of the galaxy built from EDDN. Asked for what EDEXO-API can't answer.",
    more: (
      <p>
        <strong>Receive</strong> — look-ups when EDEXO-API can&rsquo;t be reached, beside it where its data is still
        thin, and for the body details it does not keep yet (orbits, star subclass, materials). What only Spansh can do (route
        links, who sells a ship or a module, Colonize searches, carriers by callsign) works either way.
      </p>
    ),
  },
  {
    id: "edsm",
    name: "EDSM",
    line: (
      <>
        Star maps and commander profiles. Sending puts your journal — jumps, scans, times — on{" "}
        <strong>your EDSM profile</strong>.
      </>
    ),
    more: (
      <>
        <p>
          <strong>Receive</strong> — asked beside Spansh, without your name. Off, EDEXO asks EDSM nothing but the cargo of
          your wing, when you ask for that in Colonize. <strong>Look systems up as I jump</strong> asks EDEXO-API by the
          system&apos;s number; EDSM gets its name, with your commander name and key, only when EDEXO-API cannot be asked.
        </p>
        <p>
          <strong>Send</strong> — the game&apos;s own journal lines, as EDMarketConnector and EDDiscovery do; the event
          types EDSM does not want are skipped. If EDMarketConnector runs too you both upload: EDSM ignores what it has.
        </p>
        <p>
          <strong>Catch up</strong> reads your journals oldest first and sends what EDSM has not been given, as far back
          as you choose. It remembers how far it got, so stopping is safe. While you play, the last week is gone over
          every few minutes, so a few days with the app closed heal themselves.
        </p>
        <p>
          <strong>The key</strong> lives on this PC in its own file beside your settings; the app shows only its last four
          characters. Forget key deletes it and switches off what needs it. Get one from{" "}
          <a href="https://www.edsm.net/en/settings/api" target="_blank" rel="noreferrer noopener">
            edsm.net/en/settings/api
          </a>
          .
        </p>
      </>
    ),
  },
  {
    id: "inara",
    name: "Inara",
    line: (
      <>
        Commander profiles, fleets and logs. Sending keeps <strong>your Inara profile</strong> up to date.
      </>
    ),
    more: (
      <>
        <p>
          <strong>Send</strong> — your flight log (jumps, dockings, landings), ranks, reputation with the big powers,
          engineers, Powerplay rank, statistics, credits at login, your ships with their modules, stored modules,
          materials, cargo, missions and community goals. It goes after a jump or a docking, at most once a minute, and
          when you leave the game; what has not changed is not sent again. Not sent: your fights, friends, suits and the
          ship locker.
        </p>
        <p>
          <strong>One tool is enough.</strong> If EDMarketConnector or another tool already sends to Inara, leave this
          off, or your flights are logged twice.
        </p>
        <p>
          <strong>Receive</strong> — nothing. Inara&rsquo;s service takes data in and gives no markets, stations or
          systems out; those come live from EDEXO-API.
        </p>
        <p>
          <strong>The key</strong> lives on this PC in its own file beside your settings, for this commander only; the app
          shows its last four characters. Forget key deletes it and stops sending. You find it in your settings on{" "}
          <a href="https://inara.cz/elite/settings-api/" target="_blank" rel="noreferrer noopener">
            inara.cz
          </a>
          , under API keys.
        </p>
        <p>
          <strong>From now on.</strong> Ticking Send tells Inara how things are now, and what you do from here; your old
          journals are never uploaded.
        </p>
      </>
    ),
  },
  {
    id: "eddn",
    name: "EDDN",
    line: (
      <>
        The network EDSM, Spansh and Inara are built from. <strong>Your CMDR name is sent and scrambled there</strong>:
        the tools that receive it never see it.
      </>
    ),
    more: (
      <>
        <p>
          <strong>Receive</strong> — the EDDN watch: EDEXO reads what other commanders&apos; tools upload and tells you of
          the finds your rules want (Notices → EDDN watch). It only reads; the relay sees the connection, as any website
          would.
        </p>
        <p>
          <strong>Send</strong> — jumps, body scans, surface and FSS signals, organic scans (log and sample), codex
          entries, your plotted route, the stations you dock at, and the market of a station when you open it (prices,
          stock, demand). Fuel, fines, reputation and anything else about you are removed first. This app reports as
          &ldquo;EDEXO-Compare&rdquo;.{" "}
          <a href="https://github.com/EDCD/EDDN" target="_blank" rel="noreferrer noopener">
            github.com/EDCD/EDDN
          </a>
        </p>
        {ONLY_LIVE}
      </>
    ),
  },
  {
    id: "canonn",
    name: "Canonn",
    line: (
      <>
        A community science archive of discoveries. <strong>Your CMDR name is shared</strong>: there is no anonymous form.
      </>
    ),
    more: (
      <>
        <p>
          <strong>Send</strong> — organic scans, the sales that date them, codex entries, and whatever else Canonn is
          asking for, as the game wrote them. Nothing in this app depends on it.{" "}
          <a href="https://canonn.science/" target="_blank" rel="noreferrer noopener">
            canonn.science
          </a>
        </p>
        {ONLY_LIVE}
      </>
    ),
  },
];
