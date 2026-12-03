/*
  One body's candidates as the app shows them (split out of snapshot.ts, discuss item 30, 1.3.1): the species
  matches with their chances, colours and codex novelty, rarity, the other-match cards, genus certainty and
  likelihoods, achievement progress, the shared exomastery summary, the colour outliers sweep, and the per-body
  cache that keeps a snapshot cheap while nothing about a body changed.
*/

export {
  attachAchievementAdvance,
  attachCodexNovelty,
  attachCodexRegionNovelty,
  attachColourRarity,
  attachConfirmedColours,
  attachOtherMatchCardScores,
  attachOtherMatchDetailCardsToMatches,
  bodyTabLabel,
  colourPredictionMissed,
  explainLowChanceCodexFirst,
  genusCertaintyForBody,
  genusCertaintyForBodyForTests,
  genusLikelihoodsForBody,
  lowChanceWhy,
  resetColourSweepForTests,
  resolveStarForBodyTab,
  setCodexFirstLowChanceKept,
  sweepColourOutliers,
  syncRarity,
  trackedAchievementForSnapshot,
} from "./bodyDecorations.js";
export {
  ambiguityForBody,
  buildSharedExomasterySummary,
  computeAutoScanOnlyBody,
  computeBody,
  computeBodyCache,
  computeBodyCacheSignature,
  computeBodyUncached,
  organicProgressSignature,
  sharedExomasterySummary,
} from "./bodyComputeCore.js";
