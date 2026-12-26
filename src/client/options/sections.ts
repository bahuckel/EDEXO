/**
 * The pages of Options and how to open one from elsewhere: the bell, the APIs list and the codex alerts name a place in
 * Options, and `openOptions` takes the commander there.
 */
import { useEffect } from "react";

export type OptionsApp = "compare" | "colonize" | "trader";
export type OptionsSection = "look" | "notices" | "exobiology" | "online" | "phone" | "journals" | "developer";

export interface OptionsSectionInfo {
  key: OptionsSection;
  label: string;
  /** What is found there, under the name in the list. */
  holds: string;
  /** Left out of Colonize and Trader. */
  compareOnly?: boolean;
}

export const OPTIONS_SECTIONS: readonly OptionsSectionInfo[] = [
  { key: "look", label: "Look", holds: "Colours, style, header, motion" },
  { key: "notices", label: "Notices", holds: "What the bell tells you, sounds" },
  { key: "exobiology", label: "Exobiology", holds: "Map marks, predicted stars", compareOnly: true },
  { key: "online", label: "Online data", holds: "Send, receive, downloads" },
  { key: "phone", label: "Phone and screens", holds: "QR code and links" },
  { key: "journals", label: "Journals and install", holds: "History, old copies, bug reports" },
  { key: "developer", label: "Developer", holds: "Tools for the app's own data", compareOnly: true },
];

export function optionsSections(app: OptionsApp): readonly OptionsSectionInfo[] {
  return app === "compare" ? OPTIONS_SECTIONS : OPTIONS_SECTIONS.filter((s) => !s.compareOnly);
}

const LAST_LS = "edexo.options.section";

/** The page Options was left on; Look the first time. */
export function lastSection(app: OptionsApp): OptionsSection {
  let key: string | null = null;
  try {
    key = localStorage.getItem(LAST_LS);
  } catch {
    /* private window */
  }
  return optionsSections(app).find((s) => s.key === key)?.key ?? "look";
}

export function rememberSection(key: OptionsSection): void {
  try {
    localStorage.setItem(LAST_LS, key);
  } catch {
    /* private window: the page still changes */
  }
}

const OPEN_EVENT = "edexo:open-options";

/** Opens Options on a page of it. */
export function openOptions(section: OptionsSection): void {
  rememberSection(section);
  window.dispatchEvent(new CustomEvent(OPEN_EVENT));
}

/** The header's side: `open` runs when some place in the app asks for Options. */
export function useOpenOptions(open: () => void): void {
  useEffect(() => {
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, [open]);
}
