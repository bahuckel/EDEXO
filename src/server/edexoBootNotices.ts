/*
  The start's notice services (edexoBootstrap.ts startEdexo, 1.4.4 refactor; moved unchanged, same order): the session
  log, the unknown exobiology log, achievement notices, the bell, the EDDN watch with its feed and timer, the procgen
  checks and the nudge research log.
*/
import path from "node:path";
import { plottedRevision, plottedSystems } from "./navRouteLog.js";
import { achievementsList } from "./achievements.js";
import { createAchievementWatch } from "./achievementNotices.js";
import { getCachedSpeciesDatabase, setCodexFirstLowChanceKept } from "./snapshot.js";
import { getProjectRoot, resolveCommanderDataDir, resolveUserSettingsJsonPath, resolveStarChecksPath } from "./paths.js";
import { SessionLog } from "./sessionLog.js";
import { createUnknownExobioLog } from "./exobioUnknown.js";
import { createGggResearch } from "./gggResearch.js";
import { createNoticesService } from "./notices.js";
import { createEddnWatch } from "./eddn/eddnWatch.js";
import { createEddnWatchNotices } from "./eddn/eddnWatchNotices.js";
import { WatchFeed } from "./eddn/watchFeed.js";
import { createProcgenChecks, knownStarsIndex } from "./procgenChecks.js";
import { codexEntryName, codexFirstCheck, codexSpeciesName } from "./codexFirst.js";
import { createEddnCollector } from "./eddn/collector.js";
import { loadBubble } from "./eddn/collectScoreboard.js";
import { developerPopulatedSystemsPath } from "./developerPopulatedSystems.js";
import { genusNameForCodexToken } from "../shared/codexGenusNames.js";
import { getCachedPriceIndex } from "./speciesDb.js";
import { lookupPriceStrict } from "./priceList.js";
import { regionName } from "./galaxyBodyScanRows.js";
import { edastroBioRegionIds, nspSystemAddresses } from "./edastroNsp.js";
import { regionForSystem } from "./regionMapData.js";
import type { BootContext } from "./edexoBootContext.js";

export function createNoticeServices(ctx: BootContext): void {
  const { store, projectRoot } = ctx;
  ctx.sessionLog = new SessionLog();
  // New exobiology journal shapes (the Nomad, the Mk II scanner) kept for teaching the app (F-5.13).
  ctx.unknownExobio = createUnknownExobioLog(
    path.join(path.dirname(resolveUserSettingsJsonPath()), "unknown-exobiology-events.jsonl"),
    (key) => console.warn(`[edexo-compare] unknown exobiology journal line kept: ${key}`),
  );
  /* "Notify me" (guild tester report, 2026-09-30): the mail icon's notices and the record marks. */
  /*
    Achievement notices (owner, 2026-10-05): only steps reached after this start — primed before the
    first live line, read again when a set it counts from grows (server/achievementNotices.ts).
  */
  ctx.achievementWatch = createAchievementWatch({
    read: () => {
      const l = achievementsList(getProjectRoot(), store, getCachedSpeciesDatabase().species);
      return l.available ? l.achievements : null;
    },
    version: () => `${store.achievementDone.size}|${store.codexMapLogged.size}|${store.visitedSystems.size}`,
  });
  const notices = createNoticesService({
    filePath: path.join(resolveCommanderDataDir(), "edexo-notices.json"),
  });
  ctx.notices = notices;
  setCodexFirstLowChanceKept(() => notices.prefs().codexFirstLowChance ?? true);
  // EDDN watch (docs/plan-01122026-eddn-watch.md): connected only while he has it switched on; finds his rules want
  // go to the bell, at most so many an hour per rule.
  const eddnNotices = createEddnWatchNotices({
    notices,
    here: () => store.commanderPos ?? null,
    codexName: (token) => codexEntryName(projectRoot, token),
    regionAt: (p) => regionForSystem(projectRoot, p.x, p.y, p.z),
    nspKnown: (systemId64) => nspSystemAddresses().has(Number(systemId64)),
    push: () => ctx.push(),
    filePath: path.join(resolveCommanderDataDir(), "edexo-eddn-finds.json"),
  });
  ctx.eddnNotices = eddnNotices;
  // What it has seen, for the EDDN watch tab (memory only).
  const eddnFeed = new WatchFeed();
  ctx.eddnFeed = eddnFeed;
  /*
    Star predictions outside the Boxels screen and the procgen checks (owner 2026-12-01,
    docs/plan-01122026-procgen-checks.md): every system he leaves is checked against the predictor, and once after the
    journal boot every system in his journals; nothing while Options → Star predictions is "None".
  */
  const knownStars = knownStarsIndex(
    () => [...plottedSystems(), ...store.targetedSystems.values()],
    () => plottedRevision() * 100_003 + store.targetedSystems.size,
  );
  ctx.knownStars = knownStars;
  ctx.procgenChecks = createProcgenChecks({
    store: () => store,
    filePath: resolveStarChecksPath(),
    mode: () => store.starPredictions,
    booted: () => ctx.journal.bootProgress() == null,
    knownOf: knownStars,
    // Only systems of the boxels he flies (his saved ones); the boxels are made after the notices (ctx read late).
    flownBoxels: () => ctx.savedBoxels?.prefixes() ?? [],
  });
  const eddnCodexName = (token: string) => codexEntryName(projectRoot, token);
  /*
    The EDDN watch tab's collector (owner 2026-12-04, plan-1.4.4 §10d): his keep / drop rules over what the watch
    hears, the codex ledger and the scoreboard, kept in the commander's data folder.
  */
  const eddnCollector = createEddnCollector({
    speciesName: (token) => codexSpeciesName(projectRoot, token),
    genusName: (token) => genusNameForCodexToken(token),
    priceOf: (species) => lookupPriceStrict(getCachedPriceIndex(), species, species),
    codexName: eddnCodexName,
    regionName: (token) => {
      const n = /RegionName_(\d+)/i.exec(token)?.[1];
      return n != null ? regionName(Number(n)) : null;
    },
    // A bell for someone else's find: only when sure (plan §10k). EDSM's dump ships with the app and ages, so without EDAstro's
    // downloaded list a plant found since then would read "new"; and EDAstro knowing the species there but not the
    // colour leaves the colour unknown, not new.
    plantNewInRegion: (region, species, colour) => {
      const f = codexFirstCheck(projectRoot, region, species, colour, edastroBioRegionIds());
      return !!f && f.edastro && !f.edastroSpeciesOnly;
    },
    here: () => store.commanderPos ?? null,
    bubble: loadBubble(developerPopulatedSystemsPath(projectRoot)),
    notify: (rule, kept, why) =>
      eddnNotices.announce({
        ruleKey: `collect:${rule.id}`,
        label: rule.name,
        why,
        subject: kept.body.key,
        systemId64: kept.body.systemId64,
        system: kept.body.system,
        body: kept.body.body,
        distanceLy: kept.distanceLy,
        at: kept.body.lastAt,
        software: kept.software[0] ?? null,
      }),
    filePath: path.join(resolveCommanderDataDir(), "edexo-eddn-collector.json"),
  });
  ctx.eddnCollector = eddnCollector;
  // Bell finds of "new in region" whose body the collector no longer marks new (star and planet types, false before
  // 2026-12-04, plan §10k) leave the finds list and the bell.
  eddnNotices.withdraw((f) => f.ruleKey === "collect:codex-new" && eddnCollector.body(f.subject)?.values.codexNewInRegion !== true);
  const eddnWatch = createEddnWatch({
    onBody: (b, e) => {
      eddnFeed.add(e, eddnCodexName);
      eddnNotices.onBody(b);
      eddnCollector.onBody(b);
    },
    onCodex: (e) => {
      eddnFeed.add(e, eddnCodexName);
      eddnNotices.onCodex(e);
      eddnCollector.onCodex(e);
    },
    onNsp: (e) => eddnNotices.onNsp(e),
    onEnvelope: (envelope) => eddnCollector.onEnvelope(envelope),
  });
  ctx.eddnWatch = eddnWatch;
  eddnWatch.setOn(notices.prefs().eddnWatch?.on ?? false);
  let eddnMinutes = 0;
  const eddnTick = setInterval(() => {
    eddnCollector.tick();
    if (++eddnMinutes % 5 === 0) eddnNotices.tick();
  }, 60_000);
  eddnTick.unref?.();
  ctx.eddnTick = eddnTick;
  /* The nudge research log: the developer's PC only, where `ggg-research.on` is (server/gggResearch.ts). */
  ctx.gggResearch = createGggResearch({
    dir: path.dirname(resolveUserSettingsJsonPath()),
    notify: (n, at) => notices.announceGggResearch(n, at),
  });
}
