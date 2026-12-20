/**
 * What EDEXO's cockpit cards show in place of the game's own (owner 2026-12-20: "removed the in-game cards that are
 * not the bottom radar and ship + shield ones. Create new ones with the information from the original cards"): the
 * system (FSDJump / Location / CarrierJump), the comms (ReceiveText), the INFO log and notifications (a few journal
 * events, short), and the ship's live state from Status.json (pips, fire group, flags, legal state, the body near).
 * Pure: the store holds a CockpitCardsState (server/gameStateFieldsSession.ts), the journal and Status.json feed it.
 */

export interface CockpitSystem {
  name: string;
  security: string | null;
  allegiance: string | null;
  government: string | null;
  faction: string | null;
  economy: string | null;
  population: number | null;
}

export interface CockpitLine {
  at: string;
  text: string;
  /** comms: who and the channel (npc, local, wing, player, squadron, starsystem, voicechat) */
  from?: string;
  channel?: string;
  /** info: "warn" for what the game shows in red (heat, hull, interdiction, shields down) */
  warn?: boolean;
}

export interface CockpitStatus {
  /** SYS, ENG, WEP in half pips (0..8). */
  pips: [number, number, number] | null;
  /** 0-based (the game's A, B, C ...). */
  fireGroup: number | null;
  flags: number;
  flags2: number;
  legal: string | null;
  bodyName: string | null;
}

export interface CockpitCardsState {
  system: CockpitSystem | null;
  comms: CockpitLine[];
  info: CockpitLine[];
  status: CockpitStatus | null;
}

export const newCockpitCards = (): CockpitCardsState => ({ system: null, comms: [], info: [], status: null });

/** Status.json Flags bits the cards read (Frontier's journal manual). */
export const STATUS_FLAG = {
  docked: 1 << 0,
  landed: 1 << 1,
  gear: 1 << 2,
  shieldsUp: 1 << 3,
  supercruise: 1 << 4,
  faOff: 1 << 5,
  hardpoints: 1 << 6,
  lights: 1 << 8,
  cargoScoop: 1 << 9,
  silent: 1 << 10,
  scooping: 1 << 11,
  massLocked: 1 << 16,
  fsdCharging: 1 << 17,
  fsdCooldown: 1 << 18,
  lowFuel: 1 << 19,
  overheating: 1 << 20,
  inDanger: 1 << 22,
  interdicted: 1 << 23,
  inShip: 1 << 24,
} as const;

const KEEP = 8;
type Line = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const loc = (o: Line, k: string) => str(o[`${k}_Localised`]) ?? str(o[k]);

function push(list: CockpitLine[], line: CockpitLine): void {
  list.unshift(line);
  if (list.length > KEEP) list.length = KEEP;
}

/** The INFO log's lines: short, in the game's own manner; null = not one for the log. */
function infoText(o: Line): { text: string; warn?: boolean } | null {
  const e = str(o.event);
  switch (e) {
    case "Scan": {
      const body = str(o.BodyName);
      if (!body || o.ScanType === "NavBeaconDetail") return null;
      return { text: `${o.WasDiscovered === false ? "Discovered" : "Scanned"} ${body}` };
    }
    case "FSSDiscoveryScan":
      return { text: `Discovery scan: ${Number(o.BodyCount) || 0} bodies, ${Number(o.NonBodyCount) || 0} signals` };
    case "FSSAllBodiesFound":
      return { text: `All bodies found in ${str(o.SystemName) ?? "this system"}` };
    case "SAAScanComplete":
      return str(o.BodyName) ? { text: `Mapped ${str(o.BodyName)}` } : null;
    case "CodexEntry":
      return loc(o, "Name") ? { text: `${o.IsNewEntry ? "New codex entry" : "Codex"}: ${loc(o, "Name")}` } : null;
    case "ScanOrganic":
      return loc(o, "Species") ? { text: `${str(o.ScanType) ?? "Sample"}: ${loc(o, "Species")}` } : null;
    case "Docked":
      return { text: `Docked at ${str(o.StationName) ?? "the station"}` };
    case "Undocked":
      return { text: `Undocked from ${str(o.StationName) ?? "the station"}` };
    case "DockingGranted":
      return { text: `Docking granted, pad ${Number(o.LandingPad) || "?"}` };
    case "DockingDenied":
      return { text: `Docking denied: ${str(o.Reason) ?? "no reason given"}`, warn: true };
    case "FSDJump":
    case "CarrierJump":
      return str(o.StarSystem) ? { text: `Arrived in ${str(o.StarSystem)}` } : null;
    case "SupercruiseExit":
      return str(o.Body) ? { text: `Dropped at ${str(o.Body)}` } : null;
    case "ApproachBody":
      return str(o.Body) ? { text: `Approaching ${str(o.Body)}` } : null;
    case "Touchdown":
      return { text: `Touchdown${str(o.Body) ? ` on ${str(o.Body)}` : ""}` };
    case "Liftoff":
      return { text: "Liftoff" };
    case "JetConeBoost":
      return { text: `FSD supercharged x${Number(o.BoostValue) || 4}` };
    case "Interdicted":
      return { text: `Interdicted by ${loc(o, "Interdictor") ?? "someone"}`, warn: true };
    case "EscapeInterdiction":
      return { text: "Escaped the interdiction" };
    case "HeatWarning":
      return { text: "Heat above 100%", warn: true };
    case "HeatDamage":
      return { text: "Taking heat damage", warn: true };
    case "HullDamage":
      return typeof o.Health === "number" && o.PlayerPilot !== false ? { text: `Hull ${Math.round(o.Health * 100)}%`, warn: true } : null;
    case "ShieldState":
      return o.ShieldsUp === false ? { text: "Shields down", warn: true } : { text: "Shields up" };
    case "FuelScoop":
      return null;
    case "MissionAccepted":
      return loc(o, "LocalisedName") ? { text: `Mission accepted: ${loc(o, "LocalisedName")}` } : null;
    case "MissionCompleted":
      return loc(o, "LocalisedName") ? { text: `Mission completed: ${loc(o, "LocalisedName")}` } : null;
    case "Bounty":
      return typeof o.TotalReward === "number" ? { text: `Bounty ${o.TotalReward.toLocaleString("en-GB")} CR` } : null;
    case "MaterialCollected":
      return loc(o, "Name") ? { text: `Collected ${loc(o, "Name")} (${Number(o.Count) || 1})` } : null;
    default:
      return null;
  }
}

/** One journal line into the cards' state; true when it changed. */
export function cockpitJournalLine(st: CockpitCardsState, o: Line): boolean {
  const e = str(o.event);
  const at = str(o.timestamp) ?? new Date().toISOString();
  let changed = false;
  if ((e === "FSDJump" || e === "Location" || e === "CarrierJump") && str(o.StarSystem)) {
    const faction = o.SystemFaction && typeof o.SystemFaction === "object" ? str((o.SystemFaction as Line).Name) : null;
    st.system = {
      name: str(o.StarSystem)!,
      security: loc(o, "SystemSecurity"),
      allegiance: str(o.SystemAllegiance),
      government: loc(o, "SystemGovernment"),
      faction,
      economy: loc(o, "SystemEconomy"),
      population: typeof o.Population === "number" ? o.Population : null,
    };
    changed = true;
  }
  if (e === "ReceiveText") {
    const text = loc(o, "Message");
    if (text) {
      push(st.comms, { at, text, from: loc(o, "From") ?? "", channel: str(o.Channel) ?? "" });
      changed = true;
    }
  }
  const info = infoText(o);
  if (info) {
    push(st.info, { at, text: info.text, ...(info.warn ? { warn: true } : {}) });
    changed = true;
  }
  return changed;
}

/** One Status.json read into the cards' state; true when what they show changed. */
export function cockpitStatusRead(st: CockpitCardsState, s: Line): boolean {
  const pips = Array.isArray(s.Pips) && s.Pips.length === 3 && s.Pips.every((x) => typeof x === "number") ? (s.Pips as [number, number, number]) : null;
  const next: CockpitStatus = {
    pips: pips ? [pips[0], pips[1], pips[2]] : null,
    fireGroup: typeof s.FireGroup === "number" ? s.FireGroup : null,
    flags: typeof s.Flags === "number" ? s.Flags : 0,
    flags2: typeof s.Flags2 === "number" ? s.Flags2 : 0,
    legal: str(s.LegalState),
    bodyName: str(s.BodyName),
  };
  const was = st.status;
  if (
    was &&
    was.fireGroup === next.fireGroup &&
    was.flags === next.flags &&
    was.flags2 === next.flags2 &&
    was.legal === next.legal &&
    was.bodyName === next.bodyName &&
    String(was.pips) === String(next.pips)
  )
    return false;
  st.status = next;
  return true;
}

/** What the HUD channel carries (shared/dto/snapshot.ts cockpitCards). */
export interface CockpitCardsDTO extends CockpitCardsState {
  /** The interior chosen in the launcher (server/hudSkin.ts): "game" keeps the game's cards and EDEXO's stay away. */
  interior: string;
  ship: string | null;
  shipName: string | null;
  fuelCapT: { main: number | null; reserve: number | null };
}
