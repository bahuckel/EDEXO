/**
 * Open the Engineering tab on one of its views from elsewhere (1.4.7: the galaxy map's Laboratory button opens its
 * Synthesis view, owner 2026-12-13 "Fold into Engineering"). Kept until the tab takes it, and announced for a tab that
 * is already open. A module of its own, so asking does not pull the tab's chunk into the window.
 */
import { tabStore } from "./tabs/tabStore";

export type EngView = "modules" | "inventory" | "synthesis" | "onfoot" | "engineers" | "list";
export const ENG_VIEWS: readonly EngView[] = ["modules", "inventory", "synthesis", "onfoot", "engineers", "list"];
export const ENGINEERING_VIEW_EVENT = "edexo:engineering-view";
let pending: EngView | null = null;

export function openEngineering(view: EngView): void {
  pending = view;
  window.dispatchEvent(new CustomEvent(ENGINEERING_VIEW_EVENT));
  tabStore.open("engineering");
}

export function takeEngineeringView(): EngView | null {
  const v = pending;
  pending = null;
  return v;
}
