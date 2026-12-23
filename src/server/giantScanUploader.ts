/**
 * Sends the scanned gas giants (giantScans.ts) to EDEXO-API, for commanders who send there: each one once, with its
 * scan and the seven colours the game paints it in, and again only when something new says it is green (a codex entry
 * after the picture). Under the install token, as every upload there; never with the commander's name, nor when or by
 * whom it was seen. The commander's own "green" call is not sent: only what the game, the codex or the catalogue says.
 *
 * What was sent is kept with the scans, so nothing waits in a queue: a service that cannot be reached, or does not take
 * gas giants yet, is simply asked again later.
 */
import type { ExplorationScanRecord } from "../shared/types.js";
import type { GreenGiantSource, GreenGiantVerdict } from "../shared/greenGasGiant.js";
import { APP_VERSION } from "./appVersion.js";
import { nextBackoff, type EdexoApiInstall } from "./edexoApiInstall.js";
import type { GiantScanRow, GiantScans } from "./giantScans.js";

/** EDEXO-API's giants.ts takes up to 200 a request. */
const BATCH_MAX = 100;
const CHECK_MS = 60_000;
/** A service from before gas giants: asked again this much later. */
const NOT_THERE_MS = 6 * 3_600_000;
/** What makes one green for others too (not the commander's own call, nor a guess from the scan). */
const SAYS_GREEN: readonly GreenGiantSource[] = ["d3d11", "codex", "catalogue"];

/** One giant as EDEXO-API takes it: the journal's own names and units, the colours, and what says it is green. */
export function giantMessage(rec: ExplorationScanRecord, row: GiantScanRow, verdict: GreenGiantVerdict | null) {
  const sources = SAYS_GREEN.filter((s) => verdict?.sources.includes(s));
  return {
    SystemAddress: rec.systemAddress,
    StarSystem: rec.starSystem,
    BodyID: rec.bodyId,
    BodyName: rec.bodyName,
    PlanetClass: rec.planetClass,
    SurfaceTemperature: rec.surfaceTemperature,
    MassEM: rec.massEM,
    Radius: rec.radius,
    SurfaceGravity: rec.surfaceGravity,
    RotationPeriod: rec.rotationPeriod,
    AtmosphereType: rec.atmosphereType,
    AtmosphereComposition: rec.atmosphereComposition,
    colours: row.colours,
    isGreen: sources.length > 0,
    sources,
  };
}

export interface GiantScanUploadDeps {
  isEnabled: () => boolean;
  scans: Pick<GiantScans, "rows" | "markSent">;
  scanOf: (bodyKey: string) => ExplorationScanRecord | null;
  verdictOf: (rec: ExplorationScanRecord) => GreenGiantVerdict | null;
  install: Pick<EdexoApiInstall, "send">;
  onResult?: (ok: boolean, count: number) => void;
  now?: () => number;
  /** Tests call check() themselves. */
  noTimers?: boolean;
}

export interface GiantScanUploader {
  /** Sends what is new, unless it is too early to ask the service again. */
  check(): Promise<void>;
  /** The service answers again: at once. */
  retryNow(): void;
  stop(): void;
}

export function createGiantScanUploader(d: GiantScanUploadDeps): GiantScanUploader {
  const now = d.now ?? Date.now;
  let notBefore = 0;
  let backoff = 0;
  let sending = false;
  /** Sent in a request the service called wrong: not again until EDEXO starts anew. */
  const refused = new Set<string>();

  function nextBatch(): Map<string, ReturnType<typeof giantMessage>> {
    const batch = new Map<string, ReturnType<typeof giantMessage>>();
    for (const [key, row] of d.scans.rows()) {
      if (batch.size >= BATCH_MAX) break;
      const rec = refused.has(key) ? null : d.scanOf(key);
      // An id past 2^53 has lost its last digits: that would be another system.
      if (!rec || !Number.isSafeInteger(rec.systemAddress)) continue;
      const message = giantMessage(rec, row, d.verdictOf(rec));
      // Not when less says so: at a start the codex entries may still be on their way in from the journals.
      if (!row.sent || message.sources.some((s) => !row.sent!.sources.includes(s))) batch.set(key, message);
    }
    return batch;
  }

  async function check(): Promise<void> {
    if (sending) return;
    sending = true;
    try {
      while (d.isEnabled() && now() >= notBefore) {
        const batch = nextBatch();
        if (!batch.size) return;
        const { status } = await d.install.send("/v1/giants", { version: APP_VERSION, giants: [...batch.values()] });
        if (status === 200) {
          backoff = 0;
          d.scans.markSent(new Map([...batch].map(([key, m]) => [key, m.sources])));
          d.onResult?.(true, batch.size);
        } else if (status === 400 || status === 413) {
          for (const key of batch.keys()) refused.add(key);
          d.onResult?.(false, batch.size);
        } else if (status === 404) {
          notBefore = now() + NOT_THERE_MS;
        } else {
          backoff = nextBackoff(backoff);
          notBefore = now() + backoff;
        }
      }
    } finally {
      sending = false;
    }
  }

  const timer = d.noTimers ? null : setInterval(() => void check(), CHECK_MS);
  timer?.unref?.();

  return {
    check,
    retryNow() {
      backoff = 0;
      notBefore = 0;
      void check();
    },
    stop() {
      if (timer) clearInterval(timer);
    },
  };
}
