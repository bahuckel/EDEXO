/**
 * Arrow keys in a radio group (the WAI-ARIA radio group pattern). The app's choice rows are buttons with role="radio"
 * inside role="radiogroup" (Options' look settings, Engineering's view and filter rows, the EDDN score's period, the
 * Boxels strip...: 14 files). Tab reached each button, but the arrows did nothing, which a screen reader announcing
 * "radio button" promises (Fable review 2026-12-15, the reader's Engineering note: app-wide, so fixed here once).
 *
 * One listener for the whole page, as pressFx: Left / Up and Right / Down move to the previous / next radio of the same
 * group (round the ends), Home / End to the first / last. Focus moves and the radio is clicked: in a radio group the
 * choice follows the focus. Disabled radios are passed over. A key someone else already handled is left alone.
 */

const PREV = new Set(["ArrowLeft", "ArrowUp"]);
const NEXT = new Set(["ArrowRight", "ArrowDown"]);

/** The radio a key moves to from `current`, or null when the key is not one of ours or there is nowhere to go. */
export function radioGroupKeyTarget(current: Element, key: string): HTMLElement | null {
  if (current.getAttribute("role") !== "radio") return null;
  const group = current.closest('[role="radiogroup"]');
  if (!group) return null;
  const radios = [...group.querySelectorAll<HTMLElement>('[role="radio"]')].filter(
    (r) =>
      r === current ||
      (r.closest('[role="radiogroup"]') === group && !r.hasAttribute("disabled") && r.getAttribute("aria-disabled") !== "true"),
  );
  const i = radios.indexOf(current as HTMLElement);
  if (i < 0 || radios.length < 2) return null;
  const n = radios.length;
  if (PREV.has(key)) return radios[(i - 1 + n) % n]!;
  if (NEXT.has(key)) return radios[(i + 1) % n]!;
  if (key === "Home") return i === 0 ? null : radios[0]!;
  if (key === "End") return i === n - 1 ? null : radios[n - 1]!;
  return null;
}

export function onRadioGroupKeyDown(ev: KeyboardEvent): void {
  if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
  const t = ev.target;
  if (!(t instanceof Element)) return;
  const next = radioGroupKeyTarget(t, ev.key);
  if (!next) return;
  ev.preventDefault();
  next.focus();
  next.click();
}

let installed = false;

export function installRadioGroupKeys(doc: Document = document): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  doc.addEventListener("keydown", onRadioGroupKeyDown);
}
