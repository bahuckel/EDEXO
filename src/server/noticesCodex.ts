/*
  The notices of the FSS and the codex (notices.ts): a notable stellar phenomenon signalled and then named, a green gas
  giant confirmed by the codex, and a K10-Type Anomaly. Moved out of the createNoticesService closure unchanged
  (1.4.4 split).
*/
import { greenCodexId, isK10CodexName } from "../shared/greenGasGiant.js";
import { add, num, shortBodyName, str, type NoticesCore } from "./noticesCore.js";
import type { Line, NoticesContext } from "./noticesTypes.js";

/** How long after dropping at a phenomenon its codex entry still counts as naming it. */
const NSP_DROP_WINDOW_MS = 3 * 60_000;
export const NSP_SIGNAL = /^\$fixed_event_life_/i;

export function onNspSignal(c: NoticesCore, line: Line, ctx: NoticesContext): boolean {
  if (!c.state.prefs.nsp) return false;
  if (str(line.SignalType) !== "Codex" && !NSP_SIGNAL.test(str(line.SignalName))) return false;
  const cur = ctx.currentSystem();
  const addr = num(line.SystemAddress) ?? cur.address;
  return add(c, {
    id: `nsp:${addr ?? cur.name}`,
    at: str(line.timestamp) || new Date(c.now()).toISOString(),
    kind: "nsp",
    title: "Notable stellar phenomenon",
    text: `In ${cur.name} — drop in at the signal to see which`,
    system: cur.name,
    systemAddress: addr,
    body: null,
    bodyKey: null,
  });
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

export function onCodex(c: NoticesCore, line: Line): boolean {
  const { state } = c;
  const drop = c.nspDrop;
  if (!drop || !state.prefs.nsp) return false;
  const atMs = Date.parse(str(line.timestamp));
  if (!Number.isFinite(atMs) || atMs - drop.atMs > NSP_DROP_WINDOW_MS || atMs < drop.atMs) return false;
  const addr = num(line.SystemAddress) ?? drop.systemAddress;
  if (drop.systemAddress != null && addr !== drop.systemAddress) return false;
  c.nspDrop = null;
  const name = str(line.Name_Localised) || "Notable stellar phenomenon";
  const codexNew = line.IsNewEntry === true;
  // The general "one is here" notice is answered: drop it if still unread.
  state.items = state.items.filter((n) => n.id !== `nsp:${addr ?? drop.system}`);
  add(c, {
    id: `nsp:${addr ?? drop.system}:${num(line.EntryID) ?? name}`,
    at: str(line.timestamp),
    kind: "nsp",
    title: codexNew ? `${name} — new codex entry` : name,
    text: `Notable stellar phenomenon in ${str(line.System) || drop.system}`,
    system: str(line.System) || drop.system,
    systemAddress: addr,
    body: null,
    bodyKey: null,
    codexNew,
  });
  return true;
}
