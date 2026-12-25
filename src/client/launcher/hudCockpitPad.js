// @ts-check
/*
  The cockpit HUD's joysticks (owner, 2026-12-23: "circle with arrows up/down left right ... You click either the arrows
  to get a 0.01 movement or you 'drag' the middle of the joystick with your mouse to move it, the more near the edge of
  the circle, the faster"): one for the position, one for the angle (hudCockpitTab.js). An arrow is one step and goes on
  while held down; the middle moves the HUD for as long as it is held away from the centre, and springs back.
*/

/** An arrow held down goes on after this long, a step each ARROW_STEP_MS. */
const ARROW_HOLD_MS = 400;
const ARROW_STEP_MS = 60;
/** The dragged middle: how often it moves the HUD, and how far out (a share of the way to the edge) it starts to. */
const TICK_MS = 50;
const DEAD = 0.1;
/** The middle's way to the edge in px, where the page has no layout to measure. */
const REACH = 52;

/**
 * With text selected anywhere round it, a pull on a button starts a drag of that text: the browser then takes the mouse
 * away and the joystick stands still until the selection is gone.
 * @param {HTMLElement} box
 */
const noTextDrag = (box) => box.addEventListener("dragstart", (ev) => ev.preventDefault());

/**
 * A button that does one step, and goes on while it is held down.
 * @param {string} className
 * @param {string} title
 * @param {string} label  for a screen reader
 * @param {() => void} step
 */
export function arrowButton(className, title, label, step) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.title = title;
  b.setAttribute("aria-label", label);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let next;
  const goOn = () => {
    step();
    next = setTimeout(goOn, ARROW_STEP_MS);
  };
  const stop = () => clearTimeout(next);
  b.addEventListener("pointerdown", function (ev) {
    if (ev.button !== 0) return;
    stop();
    step();
    next = setTimeout(goOn, ARROW_HOLD_MS);
  });
  for (const end of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(end, stop);
  noTextDrag(b);
  // the keyboard's click (detail 0); a mouse's or finger's has made its step on the way down
  b.addEventListener("click", (ev) => void (ev.detail === 0 && step()));
  return b;
}

/**
 * The speed at a place of the dragged middle, in steps a second: none in the middle, slow beside it for the last touch,
 * the full speed at the edge.
 * @param {number} dx  right, a share of the way to the edge (-1..1)
 * @param {number} dy  down
 * @param {number} most  steps a second at the edge
 */
export function padSpeed(dx, dy, most) {
  const far = Math.min(1, Math.hypot(dx, dy));
  if (far <= DEAD) return { right: 0, down: 0 };
  const speed = most * ((far - DEAD) / (1 - DEAD)) ** 2;
  const way = Math.hypot(dx, dy);
  return { right: (dx / way) * speed, down: (dy / way) * speed };
}

/**
 * Draws a joystick into `box`.
 * @param {HTMLElement} box
 * @param {{ name: string, step: string, most: number, push: (right: number, down: number) => void }} o  its name, how
 *   one step reads, the steps a second at the edge, and what a move does (in whole steps; left and up are negative)
 * @returns {{ sideways: (only: boolean) => void }}  sideways: whether it goes left and right only
 */
export function addPad(box, o) {
  let flat = false;
  for (const [dir, right, down] of /** @type {[string, number, number][]} */ ([["up", 0, -1], ["left", -1, 0], ["right", 1, 0], ["down", 0, 1]])) {
    const title = dir.charAt(0).toUpperCase() + dir.slice(1) + " " + o.step;
    box.append(arrowButton("ck-pad-arrow ck-pad-arrow--" + dir, title, o.name + ": " + dir + " " + o.step, () => o.push(right, down)));
  }
  const knob = document.createElement("button");
  knob.type = "button";
  knob.className = "ck-knob";
  knob.tabIndex = -1; // the arrows do the same from the keyboard
  knob.setAttribute("aria-hidden", "true");
  knob.title = "Drag it: the nearer to the edge, the faster. Let go and it stops.";
  box.append(knob);
  noTextDrag(box);

  /** Where it was taken, and how far it is now. @type {{ id: number, x: number, y: number, dx: number, dy: number } | null} */
  let held = null;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;
  // what is left of a step
  let right = 0;
  let down = 0;
  const tick = () => {
    if (!held) return;
    const v = padSpeed(held.dx, held.dy, o.most);
    right += (v.right * TICK_MS) / 1000;
    down += (v.down * TICK_MS) / 1000;
    const r = Math.trunc(right);
    const d = Math.trunc(down);
    right -= r;
    down -= d;
    if (r || d) o.push(r, d);
  };
  const letGo = () => {
    held = null;
    clearInterval(timer);
    knob.classList.remove("ck-knob--held");
    knob.style.transform = "";
  };
  // taken anywhere in the ring: a press beside the middle pulls it from there
  box.addEventListener("pointerdown", function (ev) {
    if (ev.button !== 0 || knob.disabled || (ev.target !== knob && ev.target !== box)) return;
    letGo();
    held = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, dx: 0, dy: 0 };
    right = down = 0;
    knob.setPointerCapture?.(ev.pointerId); // goes on past the circle and the window
    knob.classList.add("ck-knob--held");
    timer = setInterval(tick, TICK_MS);
  });
  knob.addEventListener("pointermove", function (ev) {
    if (!held || ev.pointerId !== held.id) return;
    if (ev.buttons === 0) return letGo(); // let go where the page did not hear it
    const reach = (box.clientWidth - knob.offsetWidth) / 2 || REACH;
    let dx = (ev.clientX - held.x) / reach;
    let dy = flat ? 0 : (ev.clientY - held.y) / reach;
    const far = Math.hypot(dx, dy);
    if (far > 1) {
      dx /= far;
      dy /= far;
    }
    held.dx = dx;
    held.dy = dy;
    knob.style.transform = `translate(${dx * reach}px, ${dy * reach}px)`;
  });
  for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) knob.addEventListener(end, letGo);
  window.addEventListener("blur", letGo); // another window in front: the HUD must not run off by itself
  return {
    sideways(only) {
      if (only === flat) return;
      letGo();
      flat = only;
      box.classList.toggle("ck-pad--sideways", only);
    },
  };
}
