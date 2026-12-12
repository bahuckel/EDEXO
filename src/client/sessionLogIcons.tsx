/**
 * The Session log's icons (owner 2026-12-12: "start on the icons"): one line drawing per event (server/journalLog.ts
 * eventIcon gives the key), on a 24-unit grid, drawn in the colour of the event's kind. A key not here draws its
 * kind's glyph. These are the placeholders an image per event replaces later; the slot and its size stay.
 */
import type { ReactNode } from "react";
import type { JournalLogCategory } from "@shared/journalLog";

const ICONS: Record<string, ReactNode> = {
  /* travel */
  jump: (
    <>
      <path d="M3 12h11M10 7l5 5-5 5" />
      <path d="M19 4v16" />
    </>
  ),
  charge: <path d="M13 2L5 13h6l-1 9 8-11h-6z" />,
  pin: (
    <>
      <path d="M12 21s-6-5.6-6-11a6 6 0 0112 0c0 5.4-6 11-6 11z" />
      <circle cx="12" cy="10" r="2.2" />
    </>
  ),
  route: (
    <>
      <circle cx="5.5" cy="18" r="2" />
      <circle cx="18.5" cy="6" r="2" />
      <path d="M7.5 17.5c5-1 2-9 9-10.5" />
    </>
  ),
  "sc-in": <path d="M6 14l6-6 6 6M6 20l6-6 6 6" />,
  "sc-out": <path d="M6 4l6 6 6-6M6 10l6 6 6-6" />,
  jet: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 2v6M12 16v6M9 5l3-3 3 3M9 19l3 3 3-3" />
    </>
  ),
  ticket: <path d="M3 8h18v3a1.5 1.5 0 000 3v3H3v-3a1.5 1.5 0 000-3zM14.5 8v9" />,

  /* scans */
  star: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </>
  ),
  planet: (
    <>
      <circle cx="12" cy="12" r="6" />
      <path d="M3 15.5c2 2.2 16-1.8 18-7" />
    </>
  ),
  giant: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M5 9h14M4.2 13h15.6M6 16.8h12" />
    </>
  ),
  belt: (
    <>
      <circle cx="6" cy="14" r="1.8" />
      <circle cx="12" cy="9" r="2.4" />
      <circle cx="18" cy="14.5" r="1.6" />
      <circle cx="13" cy="17" r="1.2" />
    </>
  ),
  bary: (
    <>
      <circle cx="7" cy="12" r="2.5" />
      <circle cx="17" cy="12" r="2.5" />
      <path d="M12 8.5v7M3 12a9 5 0 0018 0" />
    </>
  ),
  radar: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 12l6-6" />
    </>
  ),
  signal: (
    <>
      <circle cx="12" cy="11" r="1.6" />
      <path d="M12 13v8M8.5 7.5a5 5 0 000 7M15.5 7.5a5 5 0 010 7M5.5 4.5a9 9 0 000 13M18.5 4.5a9 9 0 010 13" />
    </>
  ),
  map: <path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5zM9 4v13.5M15 6.5V20" />,
  codex: <path d="M5 4.5A1.5 1.5 0 016.5 3H19v15H6.5A1.5 1.5 0 005 19.5zM5 19.5A1.5 1.5 0 006.5 21H19v-3M9 7h6" />,
  data: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="2.8" />
      <path d="M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8" />
    </>
  ),
  leaf: <path d="M5 19c0-8 6-14 14-14 0 8-6 14-14 14zM5 19l8-8" />,

  /* docking and landing */
  station: (
    <>
      <path d="M12 2.5l8.5 5v9L12 21.5l-8.5-5v-9z" />
      <rect x="8.5" y="10.5" width="7" height="3" />
    </>
  ),
  undock: <path d="M12 15V3M8 7l4-4 4 4M4 13v7h16v-7" />,
  pad: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M10 16.5v-9h3a2.5 2.5 0 010 5h-3" />
    </>
  ),
  denied: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 6l12 12" />
    </>
  ),
  land: <path d="M12 3v11M8 10l4 4 4-4M4 19h16" />,
  liftoff: <path d="M12 15V4M8 8l4-4 4 4M4 19h16" />,
  orbit: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3.5a8.5 8.5 0 018.5 8.5M12 20.5A8.5 8.5 0 013.5 12" />
      <circle cx="20.5" cy="12" r="1" />
    </>
  ),

  /* combat and crime */
  crosshair: (
    <>
      <circle cx="12" cy="12" r="6.5" />
      <path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5" />
    </>
  ),
  impact: <path d="M12 3l2.2 5.6L20 7l-3.6 4.6L20 16l-5.8-1.4L12 21l-2.2-6.4L4 16l3.6-4.4L4 7l5.8 1.6z" />,
  shield: <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />,
  "shield-down": (
    <>
      <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
      <path d="M4 4l16 16" />
    </>
  ),
  skull: (
    <>
      <path d="M12 3a7 7 0 00-7 7c0 2.6 1.3 4.2 3 5.2V18h8v-2.8c1.7-1 3-2.6 3-5.2a7 7 0 00-7-7zM10 18v3M14 18v3" />
      <circle cx="9.5" cy="10.5" r="1.3" />
      <circle cx="14.5" cy="10.5" r="1.3" />
    </>
  ),
  revive: <path d="M4 12a8 8 0 102.3-5.7M4 4v4h4" />,
  medal: (
    <>
      <circle cx="12" cy="9" r="5" />
      <path d="M9 13.4L7.5 21l4.5-2.5 4.5 2.5-1.5-7.6" />
    </>
  ),
  magnet: <path d="M6 4v8a6 6 0 0012 0V4M6 8.5h4M14 8.5h4M10 4v8a2 2 0 004 0V4" />,
  warning: <path d="M12 3.5l9.5 17h-19zM12 10v4.5M12 17.5v.5" />,
  flame: <path d="M12 3c1 4 5.5 5.5 5.5 10.5a5.5 5.5 0 01-11 0c0-3 1.8-4.6 2.3-7 1.3 1.2 2 2.4 2.4 4C12 8 12.4 5.4 12 3z" />,

  /* messages */
  chat: <path d="M4 5h16v11H10l-6 4zM8 9.5h8M8 12.5h5" />,
  "chat-out": <path d="M4 5h16v11H10l-6 4zM9 10.5h6.5M13 8l2.5 2.5L13 13" />,
  people: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5a3 3 0 010 6M21 20c0-2.6-1.6-4.8-4-5.6" />
    </>
  ),

  /* missions */
  flag: <path d="M6 21V4h11l-2 4 2 4H6" />,
  "flag-done": <path d="M6 21V4h11l-2 4 2 4H6M13.5 17.5l2 2 4.5-4.5" />,
  "flag-fail": <path d="M6 21V4h11l-2 4 2 4H6M14.5 15.5l5 5M19.5 15.5l-5 5" />,
  clipboard: (
    <>
      <rect x="5.5" y="4.5" width="13" height="16.5" rx="1.5" />
      <path d="M9 4.5V3h6v1.5M8.5 10h7M8.5 14h7M8.5 18h4" />
    </>
  ),
  star5: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.2 1 6.1L12 16.9l-5.4 2.9 1-6.1-4.4-4.2 6.1-.9z" />,

  /* trade, mining, colonisation */
  cart: (
    <>
      <path d="M3 4h2.5l2.4 11h10.3l2-8H6.6" />
      <circle cx="9.5" cy="19" r="1.5" />
      <circle cx="17" cy="19" r="1.5" />
    </>
  ),
  crate: <path d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8" />,
  rock: (
    <>
      <path d="M7 4.5l6.5-1.5 5.5 4 2 6.5-3.5 6-7 1.5-6-3.5L3.5 11z" />
      <circle cx="10" cy="10" r="1.4" />
      <circle cx="15" cy="14.5" r="1" />
    </>
  ),
  drone: (
    <>
      <rect x="8.5" y="8.5" width="7" height="7" rx="1.5" />
      <path d="M8.5 8.5L5 5M15.5 8.5L19 5M8.5 15.5L5 19M15.5 15.5L19 19" />
      <circle cx="4.5" cy="4.5" r="1.5" />
      <circle cx="19.5" cy="4.5" r="1.5" />
      <circle cx="4.5" cy="19.5" r="1.5" />
      <circle cx="19.5" cy="19.5" r="1.5" />
    </>
  ),
  build: <path d="M3.5 21V10l8.5-6 8.5 6v11zM9 21v-6h6v6M3.5 10h17" />,

  /* credits */
  coin: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M14.5 9h-3.5a1.5 1.5 0 000 3h2a1.5 1.5 0 010 3H9.5M12 7.5v1.5M12 15v1.5" />
    </>
  ),
  fuel: <path d="M12 3c3 4 6 7.4 6 11a6 6 0 01-12 0c0-3.6 3-7 6-11zM9.5 15a2.5 2.5 0 002.5 2.5" />,
  wrench: <path d="M14.5 4a4.5 4.5 0 00-4.3 5.9L4 16.1 7.9 20l6.2-6.2A4.5 4.5 0 0020 9.5l-2.6 2.6-3-.4-.4-3L16.6 6A4.5 4.5 0 0014.5 4z" />,
  ammo: <path d="M7.5 10v10h3V10M7.5 10L9 5l1.5 5M13.5 10v10h3V10M13.5 10L15 5l1.5 5" />,
  chart: <path d="M5 20v-8M12 20V5M19 20v-5M3 20h18" />,

  /* ship */
  ship: <path d="M12 3l7 17-7-4-7 4z" />,
  chip: (
    <>
      <rect x="6.5" y="6.5" width="11" height="11" rx="1" />
      <path d="M9.5 2.5v4M14.5 2.5v4M9.5 17.5v4M14.5 17.5v4M2.5 9.5h4M2.5 14.5h4M17.5 9.5h4M17.5 14.5h4" />
    </>
  ),
  buggy: (
    <>
      <path d="M3 14h18v2.5H3zM6 14l2-5h8l2 5" />
      <circle cx="7" cy="18.5" r="2" />
      <circle cx="17" cy="18.5" r="2" />
    </>
  ),

  /* materials and engineering */
  hex: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5" />,
  flask: <path d="M9 3h6M10 3v6l-5.2 9.2A2 2 0 006.5 21h11a2 2 0 001.7-2.8L14 9V3M7.2 15h9.6" />,
  pack: <path d="M7 8.5a5 5 0 0110 0V21H7zM9.5 8.5V6.5a2.5 2.5 0 015 0v2M7 13.5h10M10.5 13.5v2.5h3v-2.5" />,

  /* on foot */
  person: (
    <>
      <circle cx="12" cy="5.5" r="2.3" />
      <path d="M12 8.5v6.5M8 21l4-6 4 6M7 11.5h10" />
    </>
  ),
  helmet: <path d="M5 14a7 7 0 0114 0v5H5zM8 13.5h8v3.5H8z" />,
  gun: <path d="M3 8h15v4H10l-1 7H5.5l1-7H3zM18 9.5h3M12 12v2.5" />,

  /* carrier */
  carrier: <path d="M2.5 14h19l-2.2 4.5H4.7zM6.5 14V9h11v5M10.5 9V5.5h3V9" />,

  /* game and commander */
  play: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M10 8.5l5.5 3.5-5.5 3.5z" />
    </>
  ),
  file: <path d="M6 3h8.5L19 7.5V21H6zM14 3v5h5M9 12h6M9 16h6" />,
  power: <path d="M12 3v8M7.5 6.2a7.5 7.5 0 109 0" />,
  rank: <path d="M6 10.5l6-4 6 4M6 15l6-4 6 4M6 19.5l6-4 6 4" />,
  crown: <path d="M3 8l4.5 4 4.5-6.5 4.5 6.5L21 8l-2 11H5z" />,
  camera: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <circle cx="12" cy="13.5" r="3.3" />
      <path d="M8.5 7l1.5-2.5h4L15.5 7" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
};

/** The glyph of each kind, for an event with no icon of its own. */
const KIND_ICON: Record<JournalLogCategory, string> = {
  travel: "jump",
  scan: "radar",
  bio: "leaf",
  dock: "station",
  combat: "crosshair",
  comms: "chat",
  mission: "flag",
  trade: "crate",
  money: "coin",
  ship: "ship",
  materials: "hex",
  onfoot: "person",
  carrier: "carrier",
  game: "power",
  media: "camera",
  other: "",
};

export const CATEGORY_NAME: Record<JournalLogCategory, string> = {
  travel: "Travel",
  scan: "Scans and signals",
  bio: "Exobiology",
  dock: "Docking and landing",
  combat: "Combat and crime",
  comms: "Messages and wing",
  mission: "Missions",
  trade: "Trade, mining and colonisation",
  money: "Credits",
  ship: "Ship and outfitting",
  materials: "Materials and engineering",
  onfoot: "On foot",
  carrier: "Fleet carrier",
  game: "Game and commander",
  media: "Screenshots",
  other: "Other",
};

/** The slot left of the event: the event's icon in its kind's colour. */
export function EventIcon({ icon, cat, event }: { icon: string; cat: JournalLogCategory; event: string }) {
  const drawing = ICONS[icon] ?? ICONS[KIND_ICON[cat]] ?? <circle cx="12" cy="12" r="2.5" />;
  return (
    <span className={`jlog-ico jlog-ico--${cat}`} data-event={event} data-icon={icon || KIND_ICON[cat]} title={CATEGORY_NAME[cat]} aria-hidden>
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {drawing}
      </svg>
    </span>
  );
}

/** Every icon key the client draws (tests check the server's keys against it). */
export const ICON_KEYS = Object.keys(ICONS);
