import type { Rect } from "./drop-target";
import { glideFrames, isSameRect } from "./flip";
import type { DragonApi, DragonPanel } from "./api";
import { tileOf, type Node } from "./tree";
import { withCurrentParams, type SerializedLayout } from "./serialize";

/** A landing, or a glide home. `.dragon-slot` in dragon.css follows the reflow on the same duration and curve. */
export const GLIDE_MS = 320;
export const GLIDE: KeyframeAnimationOptions = { duration: GLIDE_MS, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };

const reducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const ENTER_FRAMES: Keyframe[] = [
  { opacity: 0, transform: "scale(0.96)" },
  { opacity: 1, transform: "none" },
];
// Lets tiles travel across split containers, which clip their content.
const ANIMATING_CLASS = "tiles-animating";
/** The id of a closing tile's fade, which a glide must not cancel. */
export const EXIT_ID = "tile-exit";

let running = 0;
const settledListeners = new Set<() => void>();

/** Calls `listener` once no tile is gliding: now, or when the last glide ends. */
export function whenSettled(listener: () => void): () => void {
  if (running === 0) {
    listener();
    return () => {};
  }
  settledListeners.add(listener);
  return () => settledListeners.delete(listener);
}

export function rectOf(element: Element): Rect {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

function track(animation: Animation): void {
  running += 1;
  document.body.classList.add(ANIMATING_CLASS);
  const settle = () => {
    running -= 1;
    if (running > 0) return;
    document.body.classList.remove(ANIMATING_CLASS);
    const listeners = [...settledListeners];
    settledListeners.clear();
    listeners.forEach((listener) => listener());
  };
  animation.addEventListener("finish", settle, { once: true });
  animation.addEventListener("cancel", settle, { once: true });
}

// A tile's body is a flex child of its box, and every widget lays out from its
// body (a ResizeObserver, which runs after layout and before paint): a tile whose
// width and height glide is filled by its content, laid out at the box's own
// size, on every frame of the glide.

export function stopGliding(element: Element): void {
  element
    .getAnimations()
    .filter((animation) => animation.id !== EXIT_ID)
    .forEach((animation) => animation.cancel());
}

/**
 * Glides a tile from `before` to where it is laid out now (`after`, which the
 * engine knows without reading layout back).
 */
export function glide(element: HTMLElement, before: Rect | undefined, after: Rect = rectOf(element)): void {
  if (reducedMotion()) return;
  if (!before) {
    track(element.animate(ENTER_FRAMES, GLIDE));
    return;
  }
  if (isSameRect(before, after)) return;
  track(element.animate(glideFrames(before, after), GLIDE));
}

// Applies `change` to the layout, then glides every tile from where it was
// drawn to where it ends up. Every tile is read once before anything is
// written and the landing rects come from the engine, so a change costs one
// layout however many tiles move; measuring before cancelling keeps in-flight
// tiles continuous when changes follow each other quickly.

export function animateLayout<T>(api: DragonApi, change: () => T, heldPanelId?: string | readonly string[]): T {
  if (reducedMotion()) return change();
  const held = new Set(typeof heldPanelId === "string" ? [heldPanelId] : heldPanelId);
  const origin = api.viewport;
  // A widget behind another tab glides from the box of its tile, if the change brings it forward.
  const elementOf = (panel: DragonPanel) => {
    const shownId = api.drawnRect(panel.id) ? undefined : tileOf(api.tree, panel.id)?.id;
    return (shownId && api.getPanel(shownId)?.element) || panel.element;
  };
  const before = new Map(api.panels.filter((panel) => !held.has(panel.id)).map((panel) => [panel.id, rectOf(elementOf(panel))]));
  for (const panel of api.panels) if (!held.has(panel.id)) stopGliding(panel.element);
  const result = change();
  for (const panel of api.panels) {
    if (held.has(panel.id)) continue;
    const drawn = api.drawnRect(panel.id);
    if (api.host.hasTabs && !drawn) continue;
    glide(panel.element, before.get(panel.id), drawn && { ...drawn, left: drawn.left + origin.left, top: drawn.top + origin.top });
  }
  return result;
}

/** Puts `next` in place as one undoable step of the host's history, gliding the tiles there. */
export function changeLayout(api: DragonApi, next: Node): void {
  const before = api.toJSON();
  animateLayout(api, () => api.setTree(next));
  api.host.recordStep(before);
}

/**
 * Puts the panels, their places and sizes back as `layout` has them. Panels
 * still open keep their params; panels it brings back get the params they were
 * saved with. False when the layout could not be read. Shares are fractions,
 * so a restore is exact.
 */
export function restoreLayout(api: DragonApi, layout: SerializedLayout): boolean {
  try {
    animateLayout(api, () => api.fromJSON(withCurrentParams(layout, api.toJSON()), { reuseExistingPanels: true }));
    return true;
  } catch {
    return false;
  }
}
