/**
 * EDDN watch, steps 1-2 (docs/plan-01122026-eddn-watch.md; owner, 2026-12-01): the switch, the connection's state
 * and counters, the decoder of the five events a rule could be about, and the per-body merge window. Frames are built
 * the way the relay sends them (zlib over JSON); no test touches the live relay.
 */
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { codexTokenText, decodeNspSignal, decodeWatchEvent, type WatchEvent } from "../src/server/eddn/watchEvents.js";
import { WatchBodies } from "../src/server/eddn/watchBodies.js";
import { createEddnWatch, type WatchSubscriber } from "../src/server/eddn/eddnWatch.js";
import type { ZmtpSubscriberOptions } from "../src/server/eddn/zmtpSubscriber.js";
import { DEFAULT_NOTIFY_PREFS, mergeNotifyPrefs } from "../src/shared/notices.js";

const SYS = 353839778283;
const POS = [-1180.1875, -486.125, 1292.96875];
const env = (schema: string, message: Record<string, unknown>, software = "EDDLite") => ({
  $schemaRef: `https://eddn.edcd.io/schemas/${schema}/1`,
  header: { gatewayTimestamp: "2026-12-01T10:00:01Z", softwareName: software },
  message: { timestamp: "2026-12-01T10:00:00Z", SystemAddress: SYS, StarSystem: "Swoiwns IZ-E d12-10", StarPos: POS, ...message },
});
const scan = (over: Record<string, unknown> = {}) =>
  env("journal", {
    event: "Scan",
    ScanType: "Detailed",
    BodyName: "Swoiwns IZ-E d12-10 4 c",
    BodyID: 41,
    PlanetClass: "High metal content body",
    Landable: true,
    TerraformState: "",
    Atmosphere: "thin argon atmosphere",
    Volcanism: "",
    SurfaceGravity: 1.96,
    SurfaceTemperature: 165.2,
    SurfacePressure: 101.3,
    Radius: 2_000_000,
    MassEM: 0.12,
    DistanceFromArrivalLS: 1234.5,
    OrbitalPeriod: 86_400 * 3,
    Eccentricity: 0.01,
    OrbitalInclination: -2.5,
    TidalLock: true,
    WasDiscovered: false,
    WasMapped: false,
    WasFootfalled: false,
    ...over,
  });
const signals = (event: "FSSBodySignals" | "SAASignalsFound", extra: Record<string, unknown> = {}) =>
  env(event === "FSSBodySignals" ? "fssbodysignals" : "journal", {
    event,
    BodyName: "Swoiwns IZ-E d12-10 4 c",
    BodyID: 41,
    Signals: [
      { Type: "$SAA_SignalType_Biological;", Count: 3 },
      { Type: "$SAA_SignalType_Geological;", Count: 2 },
    ],
    ...extra,
  });
const organic = env("scanorganic", {
  event: "ScanOrganic",
  ScanType: "Log",
  Body: 41,
  Genus: "$Codex_Ent_Bacterial_Genus_Name;",
  Species: "$Codex_Ent_Bacterial_04_Name;",
  Variant: "$Codex_Ent_Bacterial_04_Tellurium_Name;",
});
const codex = env("codexentry", {
  event: "CodexEntry",
  EntryID: 1_550_501,
  Name: "$Codex_Ent_Standard_Giant_With_Water_Life_Name;",
  Region: "$Codex_RegionName_18;",
  Category: "$Codex_Category_StellarBodies;",
  SubCategory: "$Codex_SubCategory_Gas_Giants;",
  System: "Swoiwns IZ-E d12-10",
  BodyID: 7,
  BodyName: "Swoiwns IZ-E d12-10 7",
});
const frame = (e: unknown) => deflateSync(Buffer.from(JSON.stringify(e)));

describe("the decoder", () => {
  it("keeps a gas giant's helium share, for the helium-rich boxels rule", () => {
    const e = decodeWatchEvent(
      scan({ PlanetClass: "Sudarsky class I gas giant", AtmosphereComposition: [{ Name: "Hydrogen", Percent: 67.6 }, { Name: "Helium", Percent: 32.4 }] }),
    )!;
    expect(e.kind === "scan" && e.scan.heliumPct).toBe(32.4);
  });

  it("reads a body's Scan into the rule fields (journal units), with its discovered / mapped / footfall flags", () => {
    const e = decodeWatchEvent(scan())!;
    expect(e).toMatchObject({
      kind: "scan",
      systemId64: String(SYS),
      system: "Swoiwns IZ-E d12-10",
      bodyId: 41,
      body: "Swoiwns IZ-E d12-10 4 c",
      pos: { x: POS[0], y: POS[1], z: POS[2] },
      at: "2026-12-01T10:00:00Z",
      software: "EDDLite",
      discovered: false,
      mapped: false,
      footfall: false,
    });
    expect(e.kind === "scan" && e.scan).toEqual({
      planetClass: "High metal content body",
      landable: true,
      terraformState: "",
      atmosphere: "thin argon atmosphere",
      volcanism: "",
      surfaceGravity: 1.96,
      surfaceTemperature: 165.2,
      surfacePressure: 101.3,
      radius: 2_000_000,
      massEM: 0.12,
      distanceFromArrivalLs: 1234.5,
      orbitalPeriod: 259_200,
      eccentricity: 0.01,
      orbitalInclination: -2.5,
      tidalLock: true,
    });
    // A star: its type, class figures and rings.
    const star = decodeWatchEvent(
      scan({ PlanetClass: undefined, StarType: "WO", Subclass: 0, Luminosity: "VII", StellarMass: 90, Age_MY: 0, Rings: [{ Name: "A Ring" }] }),
    )!;
    expect(star.kind === "scan" && star.scan).toMatchObject({ starType: "WO", subclass: 0, luminosity: "VII", stellarMass: 90, ageMy: 0, rings: [{ name: "A Ring" }] });
  });

  it("reads signals (FSS and DSS, the DSS with its genera), organic scans and codex entries", () => {
    expect(decodeWatchEvent(signals("FSSBodySignals"))).toMatchObject({ kind: "signals", bodyId: 41, bio: 3, geo: 2, genuses: [] });
    expect(decodeWatchEvent(signals("SAASignalsFound", { Genuses: [{ Genus: "$Codex_Ent_Bacterial_Genus_Name;" }] }))).toMatchObject({
      kind: "signals",
      genuses: ["$Codex_Ent_Bacterial_Genus_Name;"],
    });
    // ScanOrganic writes "Body" for the body number.
    expect(decodeWatchEvent(organic)).toMatchObject({
      kind: "organic",
      bodyId: 41,
      species: "$Codex_Ent_Bacterial_04_Name;",
      variant: "$Codex_Ent_Bacterial_04_Tellurium_Name;",
      genus: "$Codex_Ent_Bacterial_Genus_Name;",
    });
    expect(decodeWatchEvent(codex)).toMatchObject({
      kind: "codex",
      bodyId: 7,
      body: "Swoiwns IZ-E d12-10 7",
      token: "$Codex_Ent_Standard_Giant_With_Water_Life_Name;",
      name: "standard giant with water life",
      entryId: 1_550_501,
      category: "$Codex_Category_StellarBodies;",
      region: "$Codex_RegionName_18;",
    });
    expect(codexTokenText("$Codex_RegionName_18;")).toBe("18");
  });

  it("drops everything else on the schema check, and messages it cannot place", () => {
    expect(decodeWatchEvent(env("commodity", { event: "Market" }))).toBeNull();
    expect(decodeWatchEvent(env("journal", { event: "FSDJump" }))).toBeNull();
    expect(decodeWatchEvent(env("journal", { event: "Docked" }))).toBeNull();
    // The right event under the wrong schema is not taken either.
    expect(decodeWatchEvent(env("journal", { event: "CodexEntry", Name: "$x;" }))).toBeNull();
    expect(decodeWatchEvent(scan({ SystemAddress: undefined }))).toBeNull();
    expect(decodeWatchEvent(scan({ BodyID: undefined }))).toBeNull();
    expect(decodeWatchEvent(signals("FSSBodySignals", { Signals: [{ Type: "$SAA_SignalType_Human;", Count: 1 }] }))).toBeNull();
    expect(decodeWatchEvent(env("codexentry", { event: "CodexEntry" }))).toBeNull();
    expect(decodeWatchEvent({ $schemaRef: "https://eddn.edcd.io/schemas/journal/1" })).toBeNull();
  });
});

describe("NSP signals (owner 2026-12-21)", () => {
  const sig = (signals: unknown[]) => env("fsssignaldiscovered", { event: "FSSSignalDiscovered", signals });

  it("takes the arrival signal of a phenomenon, ring or open space, and nothing else", () => {
    expect(decodeNspSignal(sig([{ SignalName: "$Fixed_Event_Life_Cloud;", SignalType: "Codex" }]))).toMatchObject({
      kind: "nsp",
      systemId64: String(SYS),
      system: "Swoiwns IZ-E d12-10",
      pos: { x: POS[0], y: POS[1], z: POS[2] },
      ring: false,
    });
    const both = sig([{ SignalName: "$USS_Type_Salvage;" }, { SignalName: "$Fixed_Event_Life_Cloud;" }, { SignalName: "$Fixed_Event_Life_Ring;" }]);
    expect(decodeNspSignal(both)?.ring).toBe(true);
    expect(decodeNspSignal(sig([{ SignalName: "$MULTIPLAYER_SCENARIO42_TITLE;", SignalType: "NavBeacon" }]))).toBeNull();
    expect(decodeNspSignal(env("journal", { event: "FSSSignalDiscovered", signals: [{ SignalName: "$Fixed_Event_Life_Cloud;" }] }))).toBeNull();
    // An NSP message is not a watch event of another kind.
    expect(decodeWatchEvent(sig([{ SignalName: "$Fixed_Event_Life_Cloud;" }]))).toBeNull();
  });
});

describe("the per-body window", () => {
  const ev = (e: unknown) => decodeWatchEvent(e as never)! as WatchEvent;

  it("joins a body's scan, signals and organic scans, the genera marking it mapped", () => {
    const w = new WatchBodies();
    w.apply(ev(scan()));
    w.apply(ev(signals("FSSBodySignals")));
    w.apply(ev(organic));
    const b = w.apply(ev(signals("SAASignalsFound", { Signals: [], Genuses: [{ Genus: "$Codex_Ent_Bacterial_Genus_Name;" }] })))!;
    expect(b).toMatchObject({
      key: `${SYS}:41`,
      system: "Swoiwns IZ-E d12-10",
      body: "Swoiwns IZ-E d12-10 4 c",
      bio: 3,
      geo: 2,
      genuses: ["$Codex_Ent_Bacterial_Genus_Name;"],
      species: ["$Codex_Ent_Bacterial_04_Name;"],
      discovered: false,
      mapped: true,
    });
    expect(b.scan?.planetClass).toBe("High metal content body");
    expect(w.size).toBe(1);
    // A codex entry is not a body.
    expect(w.apply(ev(codex))).toBeNull();
  });

  it("stays bounded: the least recently heard body goes first, and one not heard of in time is forgotten", () => {
    let t = 0;
    const w = new WatchBodies(3, 1000, () => t);
    for (const id of [1, 2, 3]) w.apply(ev(scan({ BodyID: id })));
    w.apply(ev(scan({ BodyID: 1 }))); // heard again: now the most recent
    w.apply(ev(scan({ BodyID: 4 })));
    expect(w.size).toBe(3);
    // Body 2 was the least recently heard; it is gone, so it starts afresh with no signals.
    w.apply(ev(signals("FSSBodySignals", { BodyID: 3 })));
    t = 1500;
    const fresh = w.apply(ev(scan({ BodyID: 5 })))!;
    expect(fresh.bodyId).toBe(5);
    expect(w.size).toBe(1);
  });
});

describe("the watch: switch, connection, counters", () => {
  const harness = () => {
    let t = 1_000_000;
    const made: { opts: ZmtpSubscriberOptions; started: number; stopped: number }[] = [];
    const bodies: string[] = [];
    const codexes: string[] = [];
    const nsps: string[] = [];
    const statuses: string[] = [];
    const watch = createEddnWatch({
      now: () => t,
      subscriber: (opts) => {
        const rec = { opts, started: 0, stopped: 0 };
        made.push(rec);
        const s: WatchSubscriber = {
          start: () => {
            rec.started++;
            opts.onStateChange?.("connecting");
          },
          stop: () => {
            rec.stopped++;
            opts.onStateChange?.("closed");
          },
        };
        return s;
      },
      onBody: (b) => bodies.push(b.key),
      onCodex: (e) => codexes.push(e.name),
      onNsp: (e) => nsps.push(e.system ?? ""),
      onStatus: (s) => statuses.push(s.state),
    });
    return { watch, made, bodies, codexes, nsps, statuses, tick: (ms: number) => (t += ms) };
  };

  it("opens nothing while off, one connection when switched on, and closes it when switched off", () => {
    const h = harness();
    expect(h.watch.status()).toMatchObject({ on: false, state: "off", since: null, frames: 0 });
    h.watch.setOn(false);
    expect(h.made).toHaveLength(0);
    h.watch.setOn(true);
    h.watch.setOn(true);
    expect(h.made).toHaveLength(1);
    expect(h.made[0]).toMatchObject({ started: 1, stopped: 0 });
    expect(h.made[0]!.opts).toMatchObject({ host: "eddn.edcd.io", port: 9500 });
    expect(h.watch.status()).toMatchObject({ on: true, state: "connecting" });
    h.made[0]!.opts.onStateChange?.("connected");
    expect(h.watch.status().state).toBe("connected");
    // A drop, then the subscriber trying again: reconnecting, not a first connect.
    h.made[0]!.opts.onStateChange?.("connecting");
    expect(h.watch.status().state).toBe("reconnecting");
    h.made[0]!.opts.onError?.(new Error("ECONNRESET"));
    expect(h.watch.status().lastError).toBe("ECONNRESET");
    h.watch.setOn(false);
    expect(h.made[0]!.stopped).toBe(1);
    expect(h.watch.status()).toMatchObject({ on: false, state: "off", bodies: 0 });
    expect(h.statuses.at(-1)).toBe("off");
  });

  it("counts frames and kept events, and hands bodies and codex entries on", () => {
    const h = harness();
    h.watch.setOn(true);
    const send = (e: unknown) => h.made[0]!.opts.onMessage(frame(e));
    send(scan());
    send(signals("FSSBodySignals"));
    send(env("commodity", { event: "Market" }));
    send(codex);
    send(env("fsssignaldiscovered", { event: "FSSSignalDiscovered", signals: [{ SignalName: "$Fixed_Event_Life_Ring;", SignalType: "Codex" }] }));
    h.made[0]!.opts.onMessage(Buffer.from("not a frame"));
    expect(h.watch.status()).toMatchObject({
      frames: 6,
      perMinute: 6,
      kept: { scan: 1, signals: 1, organic: 0, codex: 1, nsp: 1 },
      bodies: 1,
    });
    expect(h.bodies).toEqual([`${SYS}:41`, `${SYS}:41`]);
    expect(h.codexes).toEqual(["standard giant with water life"]);
    expect(h.nsps).toEqual(["Swoiwns IZ-E d12-10"]);
    // The last minute only.
    h.tick(61_000);
    send(organic);
    expect(h.watch.status()).toMatchObject({ frames: 7, perMinute: 1 });
    expect(h.watch.status().lastFrameAt).toBe(new Date(1_061_000).toISOString());
  });
});

describe("the setting", () => {
  it("is off by default, off in settings saved before it, and switches on and off", () => {
    expect(DEFAULT_NOTIFY_PREFS.eddnWatch).toMatchObject({ on: false });
    const { eddnWatch: _drop, ...old } = DEFAULT_NOTIFY_PREFS;
    expect(mergeNotifyPrefs(old, {}).eddnWatch).toMatchObject({ on: false });
    const on = mergeNotifyPrefs(DEFAULT_NOTIFY_PREFS, { eddnWatch: { on: true } });
    expect(on.eddnWatch).toMatchObject({ on: true });
    expect(mergeNotifyPrefs(on, { records: false }).eddnWatch).toMatchObject({ on: true });
    expect(mergeNotifyPrefs(on, { eddnWatch: { on: "yes" } }).eddnWatch).toMatchObject({ on: true });
    expect(mergeNotifyPrefs(on, { eddnWatch: { on: false } }).eddnWatch).toMatchObject({ on: false });
  });
});
