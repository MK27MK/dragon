import type { DragonApi } from "./api";
import { equalize, fits, resizeSash } from "./tree";
import { hasDragStarted } from "./drag-threshold";
import { layoutGestureState, shieldPage } from "./layout-gesture-state";
import { animateLayout, changeLayout } from "./motion";

/**
 * Gives every row and column of the workspace equal shares, as one history
 * step; does nothing when the sizes already are equal or when equal shares
 * would squeeze a tile below its minimum.
 */
export function equalizeLayout(api: DragonApi): void {
  const tree = api.tree;
  if (!tree || layoutGestureState.active) return;
  const next = equalize(tree);
  if (JSON.stringify(next) === JSON.stringify(tree) || !fits(next, api.container, api.metrics)) return;
  changeLayout(api, next);
}

/**
 * Drags one sash. The push is computed from the tree as it was when the sash
 * was grabbed, so the gesture is a pure function of the pointer and never
 * accumulates drift, and the shrinking side gives up its slack tile by tile
 * (`resizeSash`) rather than stopping at the first neighbour's minimum.
 *
 * One gesture is one history step; Escape glides the sizes back and leaves none.
 */
export function startSashDrag(api: DragonApi, index: number, event: PointerEvent): boolean {
  if (layoutGestureState.active || event.button > 0) return false;
  const sash = api.sashes[index];
  const treeAtStart = api.tree;
  if (!sash || !treeAtStart) return false;
  event.preventDefault();

  const before = api.toJSON();
  const start = sash.dir === "row" ? event.clientX : event.clientY;
  let moved = false;
  let liftShield: (() => void) | null = null;

  const stop = () => {
    layoutGestureState.active = false;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("blur", onCancel);
    window.removeEventListener("keydown", onKey, true);
    document.body.classList.remove("dragon-resizing");
    liftShield?.();
  };

  const onMove = (move: PointerEvent) => {
    if (move.pointerId !== event.pointerId) return;
    const delta = (sash.dir === "row" ? move.clientX : move.clientY) - start;
    // The resize cursor stays while the pointer outruns the sash. The sheet goes up
    // once the hand travels, so a double click still reaches the sash.
    if (!liftShield && hasDragStarted({ x: event.clientX, y: event.clientY }, { x: move.clientX, y: move.clientY })) {
      liftShield = shieldPage(sash.dir === "row" ? "col-resize" : "row-resize");
    }
    api.setTree(resizeSash(treeAtStart, sash, delta, api.container, api.metrics));
    moved = true;
  };

  const onUp = (release: PointerEvent) => {
    if (release.pointerId !== event.pointerId) return;
    stop();
    if (moved && JSON.stringify(api.toJSON().grid) !== JSON.stringify(before.grid)) api.host.recordStep(before);
  };

  // The tiles glide back to the sizes they had, as an equalize does.
  const onCancel = () => {
    stop();
    animateLayout(api, () => api.setTree(treeAtStart));
  };

  const onKey = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopImmediatePropagation();
    onCancel();
  };

  layoutGestureState.active = true;
  document.body.classList.add("dragon-resizing");
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("blur", onCancel);
  window.addEventListener("keydown", onKey, true);
  return true;
}
