// @ts-check
/*
  The HUD's cards in one list: a tick shows a card, its arrows or a drag move it. The HUD over the game has one
  (hudSettings.js) and so has every cockpit HUD slot (hudCockpitTab.js).
*/
import { fxOn } from "../motionCore";
import { HUD_SECTION_HINT, HUD_SECTION_LABEL, HUD_SECTION_ORDER } from "./hudOverlays.js";

/** A pressed row is dragged once the pointer went this far (px); less is a click, which ticks the card. */
const DRAG_PX = 5;

/**
 * @typedef {object} CardList
 * @property {string[]} keys  every card, in the list's order
 * @property {string[]} shown  the ticked ones
 * @property {boolean} [keepOne]  the last ticked card stays ticked
 * @property {(key: string, on: boolean) => void} toggle
 * @property {(from: number, to: number) => void} move
 */

/** What each list was last drawn with: its rows are kept, so what they do reads it from here. @type {WeakMap<HTMLElement, CardList>} */
const drawn = new WeakMap();

/** @param {HTMLElement} list */
const rowsOf = (list) => /** @type {HTMLElement[]} */ (Array.from(list.children));

/** @param {string} key */
const cardName = (key) => HUD_SECTION_LABEL[key] || key;

/**
 * Every card in the order the list last had, with the shown ones in the order they are shown in: a card taken off
 * keeps its place among them. Cards the list never had come after the shown ones.
 * @param {string[]} before @param {string[]} shown
 */
export function wholeOrder(before, shown) {
  const all = [...before, ...shown, ...HUD_SECTION_ORDER];
  const keys = all.filter((k, i) => HUD_SECTION_ORDER.includes(k) && all.indexOf(k) === i);
  const next = shown.filter((k) => keys.includes(k));
  return keys.map((k) => (shown.includes(k) ? /** @type {string} */ (next.shift()) : k));
}

/**
 * Draws the list, or brings the one drawn before up to date: a row the keyboard is on keeps it.
 * @param {HTMLElement} list  a `<ul class="hud-cards">`
 * @param {CardList} o
 */
export function drawCardList(list, o) {
  if (!drawn.has(list)) list.addEventListener("dragstart", (ev) => ev.preventDefault()); // no text of it dragged by the browser
  drawn.set(list, o);
  const had = new Map(rowsOf(list).map((li) => [li.dataset.card, li]));
  const rows = o.keys.map((key) => had.get(key) || cardRow(list, key));
  if (rowsOf(list).length !== rows.length || rowsOf(list).some((li, i) => li !== rows[i])) {
    const at = /** @type {HTMLElement | null} */ (list.contains(document.activeElement) ? document.activeElement : null);
    list.replaceChildren(...rows);
    at?.focus();
  }
  rows.forEach((li, i) => {
    const on = o.shown.includes(/** @type {string} */ (li.dataset.card));
    li.classList.toggle("is-on", on);
    const tick = /** @type {HTMLInputElement} */ (li.querySelector("input"));
    tick.checked = on;
    tick.disabled = on && o.keepOne === true && o.shown.length === 1;
    tick.title = tick.disabled ? "A HUD shows at least one card" : "";
    const [up, down] = /** @type {HTMLButtonElement[]} */ (Array.from(li.querySelectorAll("button")));
    const focused = document.activeElement;
    up.disabled = i === 0;
    down.disabled = i === rows.length - 1;
    // the arrow just used led to the end: the keyboard goes on with the other one
    if (focused === up && up.disabled) down.focus();
    if (focused === down && down.disabled) up.focus();
  });
}

/** @param {HTMLElement} list @param {string} key */
function cardRow(list, key) {
  const li = document.createElement("li");
  li.dataset.card = key;
  li.title = HUD_SECTION_HINT[key] || "";
  const label = document.createElement("label");
  const tick = document.createElement("input");
  tick.type = "checkbox";
  tick.addEventListener("change", () => drawn.get(list)?.toggle(key, tick.checked));
  const name = document.createElement("span");
  name.textContent = cardName(key);
  label.append(tick, name);
  const grip = document.createElement("span");
  grip.className = "hud-cards__grip";
  grip.textContent = "⠿";
  grip.title = "Drag to move";
  grip.setAttribute("aria-hidden", "true");
  li.append(label, grip);
  for (const [text, title, by] of /** @type {[string, string, number][]} */ ([["▲", "Move up", -1], ["▼", "Move down", 1]])) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.title = title;
    b.setAttribute("aria-label", title + ": " + cardName(key));
    b.addEventListener("click", () => {
      const i = rowsOf(list).indexOf(li);
      drawn.get(list)?.move(i, i + by);
    });
    li.append(b);
  }
  li.addEventListener("pointerdown", (ev) => {
    if (ev.button === 0 && !(/** @type {HTMLElement} */ (ev.target).closest("button, input"))) startDrag(ev, list, li);
  });
  return li;
}

/**
 * A row follows the pointer, the rows it passes make room, and it drops into the gap. With Options › Look › Motion ›
 * Drag to reorder off, it moves without the lift and the slide.
 * @param {PointerEvent} ev @param {HTMLElement} list @param {HTMLElement} li
 */
function startDrag(ev, list, li) {
  const rows = rowsOf(list);
  const rects = rows.map((r) => r.getBoundingClientRect());
  const from = rows.indexOf(li);
  const step = rects.length > 1 ? rects[1].top - rects[0].top : rects[0].height;
  const lift = fxOn("drag");
  let to = from;
  let dragging = false;
  /** @param {PointerEvent} e */
  const move = (e) => {
    if (e.pointerId !== ev.pointerId) return;
    if (!dragging) {
      if (Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < DRAG_PX) return;
      dragging = true;
      li.classList.add("is-lifted");
      list.classList.add("is-sorting");
      list.classList.toggle("is-still", !lift);
      try {
        li.setPointerCapture(ev.pointerId); // the moves go on arriving outside the window
      } catch {
        /* the pointer is already gone: its pointerup or pointercancel ends the drag */
      }
    }
    // kept inside the list
    const dy = Math.max(rects[0].top - rects[from].top, Math.min(rects[rects.length - 1].top - rects[from].top, e.clientY - ev.clientY));
    li.style.transform = "translateY(" + dy + "px)" + (lift ? " scale(1.03)" : "");
    to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / (step || 1))));
    rows.forEach((r, k) => {
      if (r === li) return;
      const by = k > from && k <= to ? -step : k < from && k >= to ? step : 0;
      r.style.transform = by ? "translateY(" + by + "px)" : "";
    });
  };
  /** @param {PointerEvent} e */
  const end = (e) => {
    if (e.pointerId !== ev.pointerId) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    if (!dragging) return;
    list.classList.remove("is-sorting", "is-still");
    li.classList.remove("is-lifted");
    for (const r of rows) r.style.transform = "";
    // the click that ends a drag ticks nothing
    const swallow = (/** @type {Event} */ c) => {
      c.preventDefault();
      c.stopPropagation();
    };
    list.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => list.removeEventListener("click", swallow, { capture: true }), 0);
    if (e.type === "pointerup" && to !== from) drawn.get(list)?.move(from, to);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}
