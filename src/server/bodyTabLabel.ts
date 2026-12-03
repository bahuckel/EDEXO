/*
  A body's tab label and the star system it is shown under (moved out of bodyDecorations.ts, 1.4.4 §3: the encyclopedia
  carried a copy of both, line for line; now both read this one).
*/
import type { BodyExoState } from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import { bodyKey } from "../shared/bodyKey.js";
import { shortBodyLabel } from "../shared/systemMapLabels.js";

export function resolveStarForBodyTab(b: BodyExoState, store: GameStateStore): string {
  const fromBody = b.starSystem?.trim();
  if (fromBody) return fromBody;
  const fromVisit = store.visitedSystems.get(b.systemAddress)?.trim();
  if (fromVisit) return fromVisit;
  return (store.currentSystem ?? "").trim();
}

export function bodyTabLabel(b: BodyExoState, store: GameStateStore): string {
  const sk = bodyKey(b.systemAddress, b.bodyId);
  const rec = store.explorationScans.get(sk);
  const star = resolveStarForBodyTab(b, store);
  const fromRec = rec?.bodyName?.trim();
  const fromState = b.bodyName?.trim();
  const isGeneric = (s: string) => /^body\s+\d+$/i.test(s);

  let full = "";
  if (fromRec && !isGeneric(fromRec)) full = fromRec;
  else if (fromState && !isGeneric(fromState)) full = fromState;
  else if (fromRec) full = fromRec;
  else if (fromState) full = fromState;

  if (!full) return `Body ${b.bodyId}`;
  if (isGeneric(full)) return full;
  return shortBodyLabel(full, star);
}
