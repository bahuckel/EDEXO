/*
  EDSM, Canonn, EDDN, EDEXO-API and Inara for the running app: EDSM hydration on jump, the EDSM upload catch-up and
  its live loop, and the other senders, fed from the live journal tail.
*/
import { EDSM_OFF, edexoApiFirst, edsmAllowed } from "./lookupPolicy.js";
import { edexoApiSystemDump } from "./edexoApiRemoteSystem.js";
import { remoteFromEdexoApiDump } from "./remoteSystems.js";
import { keepRemoteSystem } from "./remoteSystemsCache.js";
import path from "node:path";
import { readFileSync } from "node:fs";
import type { JournalLine } from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import { earlierParts, readJournalFull } from "./journalWatcher.js";
import { edsmSwitches, readEdsmCredentials } from "./edsmCredentials.js";
import { EdsmAutoFetcher } from "./edsmAutoFetch.js";
import { CANONN_CLIENT_VERSION, CanonnUploader } from "./canonnUpload.js";
import { eddnGameIsLive } from "./eddnUpload.js";
import { EddnUploader } from "./eddnUploader.js";
import { EdexoApiInstall } from "./edexoApiInstall.js";
import { EdexoApiUploader } from "./edexoApiUploader.js";
import { INARA_APP_ACCEPTED, InaraUploader } from "./inaraUpload.js";
import { readInaraCredentials } from "./inaraCredentials.js";
import { ownerToolsOn } from "./ownerTools.js";
import { getProjectRoot, resolveEdexoApiWaitingPath } from "./paths.js";
import { createGiantScanUploader, type GiantScanUploadDeps } from "./giantScanUploader.js";
import { edexoApiAvailable, onEdexoApiBack } from "./edexoApiAddress.js";
import { fetchEdsmBodiesAsExplorationRecords } from "./edsmSystemHydration.js";
import { runEdsmCatchUp, type EdsmCatchUpScope } from "./edsmCatchUp.js";

export type CommunityUploadsDeps = {
  store: GameStateStore;
  push: () => void;
  getJournalDir: () => string;
  getJournalPath: () => string | null;
  /** The scanned gas giants (giantScans.ts), and what is known of each. */
  giants: Pick<GiantScanUploadDeps, "scans" | "scanOf" | "verdictOf">;
};

export function createCommunityUploads({ store, push, getJournalDir, getJournalPath, giants }: CommunityUploadsDeps) {
  /** A file the game writes beside the journal (Status, NavRoute, Market), parsed; null when it cannot be read. */
  const readJournalSidecar = (file: string): unknown => {
    try {
      return JSON.parse(readFileSync(path.join(getJournalDir(), file), "utf8")) as unknown;
    } catch {
      return null;
    }
  };
  /**
   * Looking the next system up on a jump: only with the commander's own EDSM key and its switch on. With EDSM's
   * Receive box empty EDEXO-API is still asked, while it can be.
   */
  const edsmAutoFetcher = new EdsmAutoFetcher({
    isEnabled: () => edsmSwitches().autoFetch && (edsmAllowed() || edexoApiFirst("bodies")),
    needsHydration: (systemAddress, arrived) =>
      /*
       * On arrival the system is in the journal, so not knowing it means something is off and we
       * leave it alone. A jump destination is somewhere the commander has *not* been — that is the
       * whole point of asking early — so the journal-knows-it half of the gate cannot apply.
       */
      (arrived ? store.isKnownJournalSystem(systemAddress) : true) &&
      !store.hasMappableJournalExplorationForSystem(systemAddress),
    hydrate: async (systemAddress, systemName) => {
      /*
        EDEXO-API first while it is online (owner 2026-12-10: other services as its backup, if enabled; lookupPolicy):
        when it knows the system, the System card shows its bodies (remoteSystemView) and EDSM is not asked.
      */
      if (edexoApiFirst("bodies")) {
        const own = await edexoApiSystemDump(systemAddress).catch(() => undefined);
        if (own) {
          /*
            Kept as the system's looked-up record (review 2026-12-11 A8: the answer was dropped and the System card asked
            the same again; a jump target, not arrived yet, kept nothing): remoteSystemView finds it and asks no more.
          */
          const r = remoteFromEdexoApiDump(own, systemAddress, systemName);
          if (r.ok) {
            store.remoteSystems.set(systemAddress, r.system);
            store.remoteLookups.delete(systemAddress);
            keepRemoteSystem(r.system);
            push();
          }
          return { ok: true };
        }
        // Its "no record" is the answer (owner 2026-12-10): EDSM only when it could not be asked.
        if (own === null) return { ok: false, error: "EDEXO-API has no bodies of this system." };
      }
      if (!edsmAllowed()) return { ok: false, error: EDSM_OFF };
      const edsm = await fetchEdsmBodiesAsExplorationRecords(
        systemName,
        systemAddress,
        readEdsmCredentials(),
      );
      if (!edsm.ok) return { ok: false, error: edsm.error };
      store.replaceEdsmExplorationForSystem(systemAddress, edsm.records);
      push();
      return { ok: true };
    },
  });

  /**
   * One catch-up at a time.
   *
   * Two concurrent runs would both start from the same watermark and send the whole history twice —
   * harmless to EDSM, which discards duplicates, and exactly the kind of traffic a volunteer service
   * should not have to absorb from one client.
   */
  let edsmCatchUpRunning = false;
  let edsmCatchUpCancelled = false;
  /** The credentials EDSM refused last: the live timer waits an hour or until they change, the button always asks. */
  let edsmRefused: { key: string; at: number } | null = null;
  const credentialsKey = (c: { commanderName: string; apiKey: string }) => `${c.commanderName}\n${c.apiKey}`;

  /**
   * How often the live upload looks for new journal lines, and how far back it reaches.
   *
   * Three minutes because exploration data is not time-critical and a quiet tick costs nothing: the
   * discard list is cached for a day and unchanged journals are never opened, so a tick with no new
   * play makes no network request at all.
   *
   * A **week**, not everything. Wide enough to heal a gap from an app that was closed for a few days,
   * narrow enough that switching this on cannot silently start uploading four years — that is what
   * the button and its dropdown are for, and it should stay a deliberate act.
   */
  const EDSM_LIVE_INTERVAL_MS = 3 * 60 * 1000;
  const EDSM_LIVE_SCOPE = "week" as const;
  /** Asked again after this: a refusal can also be a proxy's or a maintenance page's, not the key's. */
  const EDSM_REFUSED_MS = 60 * 60 * 1000;

  /**
   * One catch-up, whoever asked for it.
   *
   * The button and the timer go through here so there is exactly one place that decides whether a
   * run may start. Two runs would read the same watermark and send the history twice.
   */
  function startEdsmRun(scope: EdsmCatchUpScope, silent = false): { ok: boolean; error?: string } {
    if (!edsmSwitches().upload) return { ok: false, error: "Turn EDSM upload on first." };
    const credentials = readEdsmCredentials();
    if (!credentials) return { ok: false, error: "Store your EDSM commander name and API key first." };
    if (edsmCatchUpRunning) return { ok: false, error: "A catch-up is already running." };
    if (silent && edsmRefused?.key === credentialsKey(credentials) && Date.now() - edsmRefused.at < EDSM_REFUSED_MS)
      return { ok: false, error: "EDSM refused this key." };
    edsmCatchUpRunning = true;
    edsmCatchUpCancelled = false;
    void runEdsmCatchUp({
      journalDir: getJournalDir(),
      credentials,
      scope,
      isCancelled: () => edsmCatchUpCancelled,
      onProgress: (p) => {
        /*
          A live tick that found nothing does not touch the panel.

          Otherwise every three minutes the progress line would blink through "0 / 214 journals" and
          back, which reads as something going wrong. A tick that actually sends is worth showing, and so is the end
          of one that went well after an error: that goes.
        */
        const clears = !p.running && !!store.edsmUploadProgress?.error;
        if (silent && p.eventsSent === 0 && !p.error && !clears) return;
        store.setEdsmUploadProgress(p);
        push();
      },
    })
      .then((p) => {
        edsmRefused = p.fatal ? { key: credentialsKey(credentials), at: Date.now() } : null;
      })
      .catch((e: unknown) => {
        // `runEdsmCatchUp` does not throw, so this is belt and braces — but a rejected promise that
        // left the flag set would make the button dead until a restart.
        console.error("[edsm] catch-up:", e);
      })
      .finally(() => {
        edsmCatchUpRunning = false;
        push();
      });
    return { ok: true };
  }

  /**
   * The live loop: the ordinary catch-up on a timer. It skips files whose size has not moved, so a tick with nothing
   * new costs no network at all.
   *
   * Unref'd so it never holds the process open, and it asks `startEdsmRun` rather than checking the
   * switches itself — a commander who turns the upload off mid-tick gets the same refusal the button
   * would get.
   */
  const edsmLiveTimer = setInterval(() => {
    if (!edsmSwitches().live) return;
    startEdsmRun(EDSM_LIVE_SCOPE, true);
  }, EDSM_LIVE_INTERVAL_MS);
  edsmLiveTimer.unref?.();

  /**
   * Contributing discoveries back to Canonn, when the commander has asked for it.
   *
   * Off unless the toggle says otherwise, and fed only from the live tail — the historical replay
   * calls `store.apply` directly, which is what keeps switching it on from uploading four years of
   * journals in one burst. See `canonnUpload.ts` for what is sent and what the commander gives up.
   */
  const canonnUploader = new CanonnUploader({
    isEnabled: () => store.canonnUploadEnabled,
    cmdrName: () => store.commanderName,
    onResult: (ok) => store.recordCanonnUploadResult(ok),
    gameState: () => {
      // The live galaxy only, as for EDDN: Canonn's records are of that one.
      if (!eddnGameIsLive(eddnUploader.state)) return null;
      const addr = store.currentSystemAddress;
      const pos = addr != null ? store.systemPositions.get(addr) : undefined;
      const name = store.currentSystem?.trim();
      if (!name) return null;
      return {
        systemName: name,
        ...(pos ? { systemCoordinates: [pos.x, pos.y, pos.z] as [number, number, number] } : {}),
        clientVersion: CANONN_CLIENT_VERSION,
        isBeta: false,
        platform: "PC" as const,
      };
    },
  });
  if (store.canonnUploadEnabled) void canonnUploader.loadWhitelist();

  /**
   * Sending live events to EDDN, when the commander has asked for it. Same live-only arrangement as
   * Canonn: `offer` is called from the live tail only. After every re-merge the sender re-learns the
   * session (game version, expansion flags, current system) from the newest journal file through
   * `observe` — see `primeEddnFromNewestJournal` — and that path never sends.
   */
  const eddnUploader = new EddnUploader({
    isEnabled: () => store.eddnUploadEnabled,
    cmdrName: () => store.commanderName,
    onResult: (ok) => store.recordEddnUploadResult(ok),
    testMode: process.env.EDEXO_EDDN_TEST === "1",
    readStatus: () => readJournalSidecar("Status.json") as Record<string, unknown> | null,
    readNavRoute: () => readJournalSidecar("NavRoute.json"),
    readMarket: () => readJournalSidecar("Market.json"),
  });

  /**
   * The same live events to EDEXO-API, EDEXO's own galaxy service (owner 2026-12-06), when the commander has asked
   * for it: batched, without the commander's name (edexoApiUploader.ts).
   */
  const install = new EdexoApiInstall();
  const edexoApiUploader = new EdexoApiUploader({
    install,
    keepFile: resolveEdexoApiWaitingPath(),
    // The switch alone decides: while the service is not answering the events wait and the uploader's backoff tries
    // again (1 to 30 min), so an outage drops none.
    isEnabled: () => store.edexoApiUploadEnabled,
    onResult: (ok, count) => store.recordEdexoApiUploadResult(ok, count),
    readStatus: () => readJournalSidecar("Status.json") as Record<string, unknown> | null,
    readNavRoute: () => readJournalSidecar("NavRoute.json"),
    readMarket: () => readJournalSidecar("Market.json"),
  });
  store.edexoApiPending = () => edexoApiUploader.pending;
  // Back after an outage: the events that waited go at once (owner 2026-12-12: "Sending data - Everywhere").
  onEdexoApiBack(() => edexoApiUploader.retryNow());

  /** Inara, with the commander's own key: the flight log, ranks, ships and stores (inaraUpload.ts). */
  const inaraUploader = new InaraUploader({
    isAvailable: () => INARA_APP_ACCEPTED || ownerToolsOn(getProjectRoot()),
    isEnabled: () => readInaraCredentials()?.send === true,
    credentials: readInaraCredentials,
    readCargo: () => readJournalSidecar("Cargo.json"),
    materials: () => {
      const { raw, mats } = store.jumponium;
      return raw && mats ? { ...raw, ...mats } : null;
    },
    onChange: push,
  });
  store.inaraUploadStatus = () => inaraUploader.status();

  /** The scanned gas giants, under the same switch and token. */
  const giantScanUploader = createGiantScanUploader({
    ...giants,
    install,
    isEnabled: () => store.edexoApiUploadEnabled && edexoApiAvailable(),
    onResult: (ok, count) => store.recordEdexoApiUploadResult(ok, count),
  });
  onEdexoApiBack(() => giantScanUploader.retryNow());

  /** Re-learn the session from the newest log, and the parts it goes on from, without sending anything. */
  async function primeEddnFromNewestJournal(): Promise<void> {
    eddnUploader.resetSession();
    edexoApiUploader.resetSession();
    inaraUploader.resetSession();
    const journalPath = getJournalPath();
    if (!journalPath) return;
    try {
      for (const file of [...earlierParts(journalPath), journalPath])
        await readJournalFull(file, (line) => {
          eddnUploader.observe(line);
          edexoApiUploader.observe(line);
          inaraUploader.observe(line);
        });
      inaraUploader.primed();
    } catch {
      /* the sender stays unprimed, which means it sends nothing until the next Fileheader */
    }
  }

  /**
   * `StartJump` is the countdown and names the destination; the rest are arrivals.
   *
   * Asking at the countdown spends the hyperspace transit on the request instead of making the
   * commander wait once they are already there. A `StartJump` with `JumpType: "Supercruise"` names
   * no system and is ignored.
   */
  function maybeAutoFetchOnArrival(line: JournalLine): void {
    const event = line.event;
    const systemName = typeof line.StarSystem === "string" ? line.StarSystem : "";
    const systemAddress = typeof line.SystemAddress === "number" ? line.SystemAddress : NaN;
    if (!systemName || !Number.isFinite(systemAddress)) return;
    if (event === "StartJump") {
      if (line.JumpType !== "Hyperspace") return;
      edsmAutoFetcher.onJumpStarted(systemAddress, systemName);
      return;
    }
    if (event !== "FSDJump" && event !== "CarrierJump" && event !== "Location") return;
    edsmAutoFetcher.onArrivedInSystem(systemAddress, systemName);
  }

  return {
    canonnUploader,
    eddnUploader,
    edexoApiUploader,
    inaraUploader,
    maybeAutoFetchOnArrival,
    primeEddnFromNewestJournal,
    startEdsmRun,
    cancelEdsmRun: (): void => {
      edsmCatchUpCancelled = true;
    },
  };
}
