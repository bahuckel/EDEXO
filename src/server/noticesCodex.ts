/*
  The notices of the FSS and the codex (notices.ts): a notable stellar phenomenon signalled and then named, a green gas
  giant confirmed by the codex, and a K10-Type Anomaly. Moved out of the createNoticesService closure unchanged
  (1.4.4 split).
*/
import { greenCodexId, isK10CodexName, K10_REGIONS, NSP_RING_SIGNAL, NSP_SIGNAL } from "../shared/greenGasGiant.js";
import { isNspCodexName } from "../shared/nspOutlook.js";
import { add, num, shortBodyName, str, type NoticesCore } from "./noticesCore.js";
import type { Line, NoticesContext } from "./noticesTypes.js";

/** How long after dropping at a phenomenon its codex entry still counts as naming it. */
const NSP_DROP_WINDOW_MS = 3 * 60_000;

export function onNspSignal(c: NoticesCore, line: Line, cur: { name: string; address: number | null }, ctx: NoticesContext): boolean {
  if (!c.state.prefs.nsp) return false;
  if (str(line.SignalType) !== "Codex" && !NSP_SIGNAL.test(str(line.SignalName))) return false;
  const addr = num(line.SystemAddress) ?? cur.address;
  if (addr !== cur.address) {
    c.nspAhead = line;
    return false;
  }
  const ring = NSP_RING_SIGNAL.test(str(line.SignalName));
  const region = c.pos && ctx.regionAt ? ctx.regionAt(c.pos) : null;
  const k10Region = region != null && K10_REGIONS.includes(region);
  const inCodex = region && addr != null ? ctx.nspCodexNote?.(addr, region) : null;
  const where = `In ${cur.name}${ring ? ", in a planet's ring" : ""}`;
  return add(c, {
    id: `nsp:${addr ?? cur.name}`,
    at: str(line.timestamp) || new Date(c.now()).toISOString(),
    kind: "nsp",
    title: k10Region ? "Notable stellar phenomenon — could be a K10" : "Notable stellar phenomenon",
    text: (k10Region
      ? `${where} — in ${region} a K10-Type Anomaly spawns only around a green gas giant: drop in to see which, and check the gas giants${ring ? " with rings" : ""}`
      : `${where} — drop in at the signal to see which`) + (inCodex ? `. ${inCodex[0]!.toUpperCase()}${inCodex.slice(1)}.` : ""),
    system: cur.name,
    systemAddress: addr,
    body: null,
    bodyKey: null,
  });
}

/** A `Location`, `FSDJump` or `CarrierJump` line: the signal written ahead of it is told now, with this system's name. */
export function onNspArrival(c: NoticesCore, line: Line, ctx: NoticesContext): boolean {
  const signal = c.nspAhead;
  c.nspAhead = null;
  const address = num(line.SystemAddress);
  if (!signal || num(signal.SystemAddress) !== address) return false;
  return onNspSignal(c, signal, { name: str(line.StarSystem), address }, ctx);
}

/** A green gas giant confirmed by the codex, or a K10 anomaly that says one is in the system. */
export function greenCodexConfirmed(c: NoticesCore, line: Line, ctx: NoticesContext): boolean {
  const { state } = c;
  if (line.event !== "Scan" && line.event !== "CodexEntry") return false;
  let changed = false;
  for (const e of c.greenCodex.observe(line)) {
    const id = `ggg-codex:${e.bodyKey}`;
    if (e.kind === "retract") {
      const before = state.items.length;
      state.items = state.items.filter((n) => n.id !== id);
      changed = changed || state.items.length !== before;
      continue;
    }
    if (!state.prefs.notable.green) continue;
    const addr = num(e.codex.SystemAddress)!;
    const system = str(e.codex.System) || ctx.currentSystem().name;
    const scanned = line.event === "Scan" ? str(line.BodyName) : (ctx.scanOf?.(e.bodyKey)?.bodyName ?? "");
    const body = shortBodyName(scanned, system) || e.bodyKey;
    changed =
      add(c, {
        id,
        at: str(e.codex.timestamp) || new Date(c.now()).toISOString(),
        kind: "notable",
        title: "Green gas giant — confirmed by the codex",
        text: `${body} in ${system}`,
        system,
        systemAddress: addr,
        body,
        bodyKey: e.bodyKey,
        codexNew: e.codex.IsNewEntry === true,
      }) || changed;
  }
  return changed;
}

export function onGreenCodex(c: NoticesCore, line: Line, ctx: NoticesContext): boolean {
  if (!c.state.prefs.notable.green) return false;
  const addr = num(line.SystemAddress);
  if (addr == null) return false;
  const name = str(line.Name);
  const system = str(line.System) || ctx.currentSystem().name;
  const at = str(line.timestamp) || new Date(c.now()).toISOString();
  // A green codex entry's notice goes out with its body's scan (greenCodexConfirmed below).
  if (greenCodexId(name)) return false;
  if (isK10CodexName(name)) {
    return add(c, {
      id: `k10:${addr}`,
      at,
      kind: "notable",
      title: "K10-Type Anomaly — a green gas giant is likely here",
      text: `${system}: K10 anomalies spawn only around green gas giants. Look at its gas giants.`,
      system,
      systemAddress: addr,
      body: null,
      bodyKey: null,
    });
  }
  return false;
}

/**
 * A phenomenon named: every codex entry of an NSP family (owner 2026-12-21: "any NSP and its type should be equal to a
 * notice"), and any codex entry within NSP_DROP_WINDOW_MS of dropping at an NSP signal (a family the list misses).
 * One notice per type per system; it answers the general "one is here" notice of the signal.
 */
export function onCodex(c: NoticesCore, line: Line): boolean {
  const { state } = c;
  if (!state.prefs.nsp) return false;
  const drop = c.nspDrop;
  const atMs = Date.parse(str(line.timestamp));
  const lineAddr = num(line.SystemAddress);
  const inDrop =
    drop != null &&
    Number.isFinite(atMs) &&
    atMs >= drop.atMs &&
    atMs - drop.atMs <= NSP_DROP_WINDOW_MS &&
    (drop.systemAddress == null || (lineAddr ?? drop.systemAddress) === drop.systemAddress);
  const codexName = str(line.Name);
  if (!inDrop && !isNspCodexName(codexName)) return false;
  if (inDrop) c.nspDrop = null;
  const system = str(line.System) || drop?.system || "";
  const addr = lineAddr ?? drop?.systemAddress ?? null;
  const name = str(line.Name_Localised) || "Notable stellar phenomenon";
  const codexNew = line.IsNewEntry === true;
  const k10 = isK10CodexName(codexName);
  // The general "one is here" notice is answered: drop it if still unread.
  const before = state.items.length;
  state.items = state.items.filter((n) => n.id !== `nsp:${addr ?? system}`);
  const added = add(c, {
    id: `nsp:${addr ?? system}:${num(line.EntryID) ?? name}`,
    at: str(line.timestamp) || new Date(c.now()).toISOString(),
    kind: "nsp",
    title: codexNew ? `${name} — new codex entry` : name,
    text: k10
      ? `Notable stellar phenomenon in ${system} — a K10 spawns only around a green gas giant: check the gas giants here`
      : `Notable stellar phenomenon in ${system}`,
    system,
    systemAddress: addr,
    body: null,
    bodyKey: null,
    codexNew,
  });
  return added || state.items.length !== before;
}
