import { drawnRect, type DragonApi, type DragonPanelApi } from "./api";
import {
  containersAt,
  hasLeaf,
  insert,
  insertAtRoot,
  insertTab,
  layout,
  leaf,
  leafIds,
  parentDirOf,
  remove,
  reorder,
  resizeSash,
  sameArrangement,
  showTab,
  tabsOf,
  tileOf,
  tilesOf,
  type Edge,
  type Leaf,
  type Metrics,
  type Node,
  type Rect,
  type Sash,
} from "./tree";
import { hasDragStarted } from "./drag-threshold";
import { approach, floatingRect, grabOf, type Size } from "./flip";
import { layoutGestureState, shieldPage } from "./layout-gesture-state";
import { dragHand, dropZones, isInside, zoneAt, type DropZone, type Placement, type Point } from "./drop-target";
import { clearZones, drawZones, showsZones } from "./zone-overlay";
import { animateLayout, glide, GLIDE_MS, rectOf, stopGliding } from "./motion";
import { sameWidgets, withCurrentParams, type SerializedLayout } from "./serialize";

/** How long a new drop must hold the aim before the layout moves: a sweep across a zone, or a tremor on its border, moves nothing. */
export const DWELL_MS = 100;
/** How far the aim must leave the zone that made the current move before another zone is heard. */
export const HOLD_MARGIN = 24;
/** The held tile reaches its slot's size (95%, three time constants) over the reflow's own glide, so the two move as one. */
const RESIZE_MS = GLIDE_MS / 3;
const ROOT_BAND = 20;
const ACTIVE_CLASS = "tile-drag-active";
const LIFTED_CLASS = "tile-lifted";
const LANDING_CLASS = "tile-landing";
const FLOATING_STYLES = ["transform", "width", "height"] as const;
/** WebKit lets a selection start inside `user-select: none`: a press on a header would select the text the drag sweeps over. */
const preventSelection = (event: Event) => event.preventDefault();

const EDGES: readonly Edge[] = ["left", "right", "top", "bottom"];

/** The drop a gesture aims at: the tree it would make, and the tile it lands against. */
export type Candidate = { tree: Node; placement: Placement; zone: DropZone };

const inPage = (rect: Rect, origin: Rect): Rect => ({ ...rect, left: rect.left + origin.left, top: rect.top + origin.top });

/** The height of the headers, which are the tab bars too; 0 in a workspace without tabs. */
const barHeightOf = (api: DragonApi) =>
  api.host.hasTabs ? Math.max(0, ...api.panels.map(({ mounted }) => mounted?.querySelector<HTMLElement>(":scope > .dragon-header")?.offsetHeight ?? 0)) : 0;

/**
 * The zones a drag of `dragged`, a widget or a tile with its tabs, aims at,
 * drawn on `tested`, the tree as the user sees it: the dragged tile's slot
 * keeps the layout, every other tile is cut into the zones `dropZones` gives
 * it, and the workspace's edges take a band each. A tile that keeps other tabs
 * as the drag takes one of its own is an other tile.
 */
export function zonesOf(
  api: DragonApi,
  tested: Node,
  dragged: string | Leaf,
  start: Point,
  origin: Rect = api.viewport,
  barHeightPx = barHeightOf(api),
): DropZone[] {
  const container = { left: origin.left, top: origin.top, width: origin.width, height: origin.height };
  const without = remove(tested, dragged);
  const { rects } = layout(tested, api.container, api.metrics);
  const draggedIds = typeof dragged === "string" ? [dragged] : tabsOf(dragged);
  const [draggedId] = draggedIds;
  const tiles = tilesOf(tested).map((tile) => {
    const otherTabs = tabsOf(tile).filter((id) => !draggedIds.includes(id));
    const id = otherTabs[0] ?? draggedId;
    return {
      id,
      rect: inPage(rects[tile.id], origin),
      // Its edges read on the tree the drop is built in, without the dragged tile.
      dir: without && id !== draggedId ? parentDirOf(without, id) : parentDirOf(tested, id),
      levels: Object.fromEntries(EDGES.map((edge) => [edge, containersAt(tested, id, edge).length])),
      ...(api.host.hasTabs && {
        tabs: {
          nOfTabs: otherTabs.length,
          nOfDraggedTabs: draggedIds.length,
          barHeightPx,
          hasDraggedTabs: otherTabs.length < tabsOf(tile).length,
        },
      }),
    };
  });
  return dropZones({ tiles, draggedId, container, start, rootBand: ROOT_BAND });
}

/**
 * The tree the gesture would commit, computed by Dragon itself rather than
 * read back from a library after the fact. The aim (the pointer for the
 * workspace's edges, `dragHand` for the tiles) picks a zone of `hit`, the tree
 * as the user sees it, which is the one the drag has already moved to, and the
 * zone's placement is applied to `base`, the tree as it was grabbed, so a
 * share is never halved twice. Null in the dragged tile's own slot, in a
 * corner, and, without `hit`, when the drop changes nothing; with `hit` the
 * candidate may equal `base`, which means "back where it was".
 */
export function aim(
  api: DragonApi,
  dragged: string | Leaf,
  start: Point,
  pointer: Point,
  grabbedAt: Rect,
  base?: Node | null,
  hit?: Node | null,
  zones?: readonly DropZone[],
): Candidate | null {
  const tree = base ?? api.tree;
  if (!tree) return null;
  const without = remove(tree, dragged);
  if (!without) return null;
  const zone = zoneAt(zones ?? zonesOf(api, hit ?? tree, dragged, start), pointer, dragHand(start, grabbedAt, pointer));
  const target = zone?.placement;
  if (!zone || !target) return null;
  const draggedId = typeof dragged === "string" ? dragged : dragged.id;
  const isWholeTile = !tabsOf(tileOf(tree, draggedId) ?? leaf(draggedId)).some((id) => hasLeaf(without, id));
  const dropped =
    "tabIndex" in target
      ? insertTab(without, target.tileId, dragged, target.tabIndex)
      : target.tileId === null
        ? insertAtRoot(without, target.edge, dragged)
        : // Among siblings the tile only changes place: its neighbours keep their shares.
          (isWholeTile && !target.level && reorder(tree, draggedId, target.tileId, target.edge)) ||
          insert(without, target.tileId, target.edge, dragged, target.level);
  const candidate: Candidate = { tree: dropped, placement: target, zone };
  // The drop the tile already sits at changes nothing, so it must not reshare
  // the row: this is the whole of "no unrelated tile moves".
  return !hit && sameArrangement(candidate.tree, tree) ? null : candidate;
}

function lift(element: HTMLElement): void {
  element.classList.add(LIFTED_CLASS);
}

/**
 * Puts the lifted tile down. The floating styles it drops are the engine's own
 * inline rect, so the engine writes the tiles again straight after: a tile
 * never ends a gesture without the geometry the tree gives it.
 */
function settle(api: DragonApi): void {
  api.element?.querySelectorAll<HTMLElement>(`.${LIFTED_CLASS}`).forEach((element) => {
    element.classList.remove(LIFTED_CLASS);
    delete element.dataset.overTabs;
    FLOATING_STYLES.forEach((property) => element.style.removeProperty(property));
  });
  api.draw();
}

function float(element: HTMLElement, slot: Rect, { left, top, width, height }: Rect): void {
  element.style.transform = `translate(${left - slot.left}px, ${top - slot.top}px)`;
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
}

const SLOT_CLASS = "dragon-slot";
const DETACHED_SLOT_CLASS = "dragon-slot-detached";
/** The most of the workspace a detached tile covers: more would hide the preview of its drop. */
const DETACHED_SHARE: Size = { width: 0.3, height: 0.4 };
/** A detached tile released this close to where the drag started goes back to its place. */
const HOME_REACH_PX = 40;

/** The slot a held tile lands in, in the host's coordinates. */
function placeSlot(slot: HTMLElement, container: HTMLElement | null, rect: Rect, isShown: boolean): void {
  if (!container) return;
  if (slot.parentElement !== container) container.append(slot);
  slot.hidden = !isShown;
  slot.style.left = `${rect.left}px`;
  slot.style.top = `${rect.top}px`;
  slot.style.width = `${rect.width}px`;
  slot.style.height = `${rect.height}px`;
}

function raiseUntilLanded(element: HTMLElement): void {
  element.classList.add(LANDING_CLASS);
  void Promise.allSettled(element.getAnimations().map(({ finished }) => finished)).then(() =>
    element.classList.remove(LANDING_CLASS),
  );
}

const samePanels = (api: DragonApi, ids: ReadonlySet<string>) => sameWidgets(ids, api.panels.map(({ id }) => id));

const sameBox = (a: Rect, b: Rect) => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

export type TileDragOptions = {
  grabbedAt?: Rect;
  before?: SerializedLayout;
  discardOnCancel?: boolean;
  /** Whether the drag takes the other tabs of the tile along. Without it a tab leaves its tile alone. */
  isWholeTile?: boolean;
};

/**
 * A tile drag. The workspace draws the other tiles without the held one, and
 * commits the drop the pointer is over on release. The release leaves one
 * history step; Escape puts the tree back exactly as it was and leaves none.
 *
 * With the host's `live-reflow` mode the workspace commits the candidate tree
 * while the drag is in flight instead, once the aim has held its zone for
 * DWELL_MS, and a move once made is kept until the aim clearly leaves the zone
 * that made it. A drop that makes a tab waits for the release in this mode too:
 * a tile that made room for it would hide the tab bar it goes in.
 */
export function startTileDrag(api: DragonApi, panel: DragonPanelApi, event: PointerEvent, options: TileDragOptions = {}): boolean {
  if (layoutGestureState.active || event.button > 0 || api.hasMaximizedGroup()) return false;
  if (!api.element) return false;

  const { trash, recordStep, closeTile } = api.host;
  const participants = api.toJSON();
  const participantIds = new Set(Object.keys(participants.panels));
  // A drag brings its tab forward, as a press on it does.
  const treeAtStart = api.tree && showTab(api.tree, panel.id);
  const homeTile = tileOf(treeAtStart, panel.id) ?? leaf(panel.id);
  const dragged = options.isWholeTile ? homeTile : leaf(panel.id);
  /** The layout without the dragged tile; null for a lone tile, which leaves none. */
  const remaining = treeAtStart && remove(treeAtStart, dragged);
  const isLive = api.host.dragMode?.() === "live-reflow";
  /** The layout a detached tile leaves; null in live reflow mode. */
  const vacated = isLive ? null : remaining;
  /** The tab its tile shows once the drag has taken the dragged one; none when it takes them all. */
  const revealedId = remaining && tilesOf(remaining).find(({ id }) => tabsOf(homeTile).includes(id))?.id;
  // The slot is only shown: the drop is decided by the zones, shown or not.
  const isShowingSlot = vacated !== null || api.host.showsDropPreview();
  const start: Point = { x: event.clientX, y: event.clientY };
  // A tab behind another one has no box of its own yet.
  const shownId = tileOf(api.tree, panel.id)?.id ?? panel.id;
  const tileAtStart = options.grabbedAt ?? rectOf(api.getPanel(shownId)?.element ?? panel.element);
  // The hand is measured from this box: a detached tile, smaller than the one grabbed, aims with the pointer itself.
  const aimBox: Rect = vacated ? { left: start.x, top: start.y, width: 0, height: 0 } : tileAtStart;
  const grab = grabOf(tileAtStart, start);
  let pointer = start;
  let started = false;
  let size: Size = { width: tileAtStart.width, height: tileAtStart.height };
  let renderedAt = 0;
  let hasMoved = false;
  /** The live move the gesture last made, which the pointer is tested against. */
  let accepted = vacated ?? treeAtStart;
  /** The layout a release makes of a detached tile, or of a new tab. */
  let landing = treeAtStart;
  /** The zone of the tab a release makes; null for any other drop. */
  let tabZone: DropZone | null = null;
  let previewedZone: DropZone | null = null;
  let barHeightPx = 0;
  /** The zone that made that move, as it was drawn then: the move holds while the aim stays in it. */
  let committed: DropZone | null = null;
  /** A drop the aim has held since `since`, which becomes the move once it has held it for DWELL_MS. */
  let pending: { tree: Node; since: number } | null = null;
  const isShowingZones = showsZones();
  let frame = 0;
  let ended = false;
  let liftShield: (() => void) | null = null;
  const slotElement = document.createElement("div");
  // The host's place on the page, read when the drag starts and when the window
  // resizes: read on every frame, it forced a layout after the charts' own frame
  // callbacks had resized their canvases. Its size is the engine's, kept by its observer.
  let hostOrigin: Point = { x: 0, y: 0 };
  const measureHost = () => {
    const { left, top } = api.viewport;
    hostOrigin = { x: left, y: top };
  };
  const viewportNow = (): Rect => ({ ...api.container, left: hostOrigin.x, top: hostOrigin.y });

  // A held pointer aims once and finds the slot once, not once a frame: each is
  // kept while nothing it reads (pointer, trees, the host's box, the metrics) changes.
  let lastAim: { pointer: Point; accepted: Node | null; viewport: Rect; metrics: Metrics; candidate: Candidate | null } | null = null;
  let lastZones: { accepted: Node | null; viewport: Rect; metrics: Metrics; zones: DropZone[] } | null = null;
  let lastSlot: { tree: Node; viewport: Rect; metrics: Metrics; rect: Rect } | null = null;

  /** The zones of the tree the drag has moved to, drawn once per move rather than once per frame. */
  const zonesNow = (viewport: Rect) => {
    const { metrics } = api;
    if (lastZones && lastZones.accepted === accepted && lastZones.metrics === metrics && sameBox(lastZones.viewport, viewport)) return lastZones.zones;
    const zones = accepted ? zonesOf(api, accepted, dragged, start, viewport, barHeightPx) : [];
    lastZones = { accepted, viewport, metrics, zones };
    return zones;
  };

  const aimNow = (viewport: Rect) => {
    const { metrics } = api;
    if (lastAim && lastAim.pointer === pointer && lastAim.accepted === accepted && lastAim.metrics === metrics && sameBox(lastAim.viewport, viewport))
      return lastAim.candidate;
    const candidate = aim(api, dragged, start, pointer, aimBox, treeAtStart, accepted, zonesNow(viewport));
    lastAim = { pointer, accepted, viewport, metrics, candidate };
    return candidate;
  };

  /** Where the dragged tile is drawn from: its slot in the tree as it stands. */
  const slotOf = (viewport: Rect) => {
    const { tree, metrics } = api;
    if (!tree) return tileAtStart;
    if (lastSlot && lastSlot.tree === tree && lastSlot.metrics === metrics && sameBox(lastSlot.viewport, viewport)) return lastSlot.rect;
    const rect = layout(tree, api.container, metrics).rects[panel.id];
    // Whole pixels, as the engine draws the slot: the body is laid out at the size it will have there.
    const drawn = rect ? drawnRect(inPage(rect, viewport)) : tileAtStart;
    lastSlot = { tree, viewport, metrics, rect: drawn };
    return drawn;
  };

  /** The tree drawn under the held tile when it is not `api.tree`. In live reflow a tile that the drag took a tab from shows its next one. */
  const shownTree = () => vacated ?? (revealedId && treeAtStart && !hasMoved ? showTab(treeAtStart, revealedId) : null);

  /** Draws the tab a release makes in the bar it goes in, behind the tab in front there. */
  const previewTab = () => {
    if (tabZone === previewedZone) return;
    previewedZone = tabZone;
    const base = shownTree() ?? api.tree;
    const target = tabZone?.placement;
    if (!base || !target || !("tabIndex" in target)) return api.preview(shownTree(), tabsOf(dragged));
    const frontId = tileOf(base, target.tileId)?.id ?? target.tileId;
    // The tab bar the drag started from already has the dragged tab. Any other tile leaves the held one its place.
    const others = tabsOf(tileOf(base, target.tileId) ?? leaf(frontId)).includes(panel.id) ? remove(base, dragged) : base;
    if (others) api.preview(showTab(insertTab(others, target.tileId, dragged, target.tabIndex), frontId), tabsOf(dragged));
  };

  const begin = (now: number) => {
    if (shownId !== panel.id) api.setActivePanel(panel.id);
    measureHost();
    barHeightPx = barHeightOf(api);
    window.addEventListener("resize", measureHost);
    document.body.classList.add(ACTIVE_CLASS);
    liftShield = shieldPage("grabbing");
    stopGliding(panel.element);
    lift(panel.element);
    if (vacated || revealedId) animateLayout(api, () => api.preview(shownTree(), tabsOf(dragged)), panel.id);
    trash.begin(panel.id);
    started = true;
    renderedAt = now;
  };

  // The grabbed tree itself when a drop changes nothing, every share as it was.
  const committedTree = (tree: Node) => (treeAtStart && sameArrangement(tree, treeAtStart) ? treeAtStart : tree);

  const chooseLanding = ({ tree, placement, zone }: Candidate) => {
    landing = committedTree(tree);
    tabZone = "tabIndex" in placement ? zone : null;
  };

  /** The tiles under a detached one stay still, so its drop follows the pointer with no dwell. Between two zones it keeps the last. */
  const aimLanding = (viewport: Rect) => {
    if (Math.hypot(pointer.x - start.x, pointer.y - start.y) < HOME_REACH_PX) {
      landing = treeAtStart;
      tabZone = null;
      return;
    }
    const aimed = aimNow(viewport);
    if (aimed) chooseLanding(aimed);
  };

  const retarget = (now: number, viewport: Rect) => {
    tabZone = null;
    // Over the trash the workspace holds the shape it had: the tile is about
    // to go, and putting it back for a frame would only flicker.
    if (api.panels.length < 2 || trash.get()?.over) {
      pending = null;
      return;
    }
    // Always aimed at the tree as it was grabbed, never at the one the last
    // frame committed: a share is halved once per gesture instead of once per
    // frame, and an aim that comes to nothing puts the workspace back exactly
    // as it was. No drop under the aim keeps the move already made.
    const aimed = aimNow(viewport);
    // Commitment: a move holds while the aim stays within HOLD_MARGIN of the
    // zone that made it, as that zone was drawn before the tiles reflowed, so
    // the reflow cannot slide another zone under a still pointer.
    if (committed && isInside(committed, pointer, dragHand(start, tileAtStart, pointer), HOLD_MARGIN)) {
      pending = null;
      return;
    }
    if (aimed && "tabIndex" in aimed.placement) {
      pending = null;
      chooseLanding(aimed);
      return;
    }
    if (!aimed || sameArrangement(aimed.tree, api.tree)) {
      pending = null;
      return;
    }
    // Hysteresis: a new drop moves the layout once the aim has held it for DWELL_MS.
    if (!pending || !sameArrangement(pending.tree, aimed.tree)) {
      pending = { tree: aimed.tree, since: now };
      return;
    }
    if (now - pending.since < DWELL_MS) return;
    pending = null;
    animateLayout(api, () => api.setTree(committedTree(aimed.tree)), panel.id);
    committed = aimed.zone;
    accepted = api.tree;
    hasMoved = !sameArrangement(api.tree, treeAtStart);
  };

  const render = (now: number) => {
    if (!started) return;
    if (!samePanels(api, participantIds)) return abandon();
    // Nothing below reads the layout: the frame only writes.
    const viewport = viewportNow();
    if (vacated) aimLanding(viewport);
    else retarget(now, viewport);
    previewTab();
    const element = panel.element;
    if (api.host.hasTabs) element.dataset.overTabs = String(Boolean(tabZone?.preview));
    if (!element.classList.contains(LIFTED_CLASS)) lift(element);
    const slot = slotOf(viewport);
    const heldSize = vacated
      ? { width: Math.min(slot.width, viewport.width * DETACHED_SHARE.width), height: Math.min(slot.height, viewport.height * DETACHED_SHARE.height) }
      : slot;
    size = approach(size, heldSize, now - renderedAt, RESIZE_MS);
    // The body follows the box the tile floats at, so its widget lays out at that size on every frame.
    float(element, slot, floatingRect(pointer, grab, size));
    // Over the trash the tile lands nowhere: no slot.
    const landingRect = tabZone?.preview
      ? drawnRect(inPage(tabZone.preview, { ...viewport, left: -viewport.left, top: -viewport.top }))
      : (vacated || tabZone) && landing
        ? drawnRect(layout(landing, api.container, api.metrics).rects[panel.id])
        : api.drawnRect(panel.id);
    slotElement.className = vacated || tabZone ? `${SLOT_CLASS} ${DETACHED_SLOT_CLASS}` : SLOT_CLASS;
    if ((isShowingSlot || tabZone) && landingRect) placeSlot(slotElement, element.parentElement, landingRect, !trash.get()?.over);
    if (isShowingZones && api.element)
      drawZones(api.element, viewport, zonesNow(viewport), {
        pointer,
        hand: dragHand(start, aimBox, pointer),
        committed,
        holdMargin: HOLD_MARGIN,
        pendingFor: pending ? Math.min(1, (now - pending.since) / DWELL_MS) : 0,
      });
    renderedAt = now;
    frame = requestAnimationFrame(render);
  };

  const onMove = (move: PointerEvent) => {
    if (ended || move.pointerId !== event.pointerId) return;
    if (!samePanels(api, participantIds)) return abandon();
    pointer = { x: move.clientX, y: move.clientY };
    if ((move.buttons & 1) === 0) return onDrop(move);
    if (started) {
      trash.move(pointer);
      return;
    }
    if (!hasDragStarted(start, pointer)) return;
    begin(performance.now());
    trash.move(pointer);
    frame = requestAnimationFrame(render);
  };

  const stop = () => {
    ended = true;
    layoutGestureState.active = false;
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onDrop);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("blur", onCancel);
    window.removeEventListener("resize", measureHost);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("selectstart", preventSelection, true);
    document.body.classList.remove(ACTIVE_CLASS);
    liftShield?.();
    liftShield = null;
    slotElement.remove();
    if (api.element) clearZones(api.element);
    trash.end();
  };

  /** Glides the held tile to its place from `before`, its box on the page as the hand left it. */
  const land = (before = rectOf(panel.element)) => {
    if (!api.getPanel(panel.id)) return settle(api);
    const element = panel.element;
    const origin = api.viewport;
    settle(api);
    const drawn = api.drawnRect(panel.id);
    glide(element, before, drawn && { ...drawn, left: drawn.left + origin.left, top: drawn.top + origin.top });
    raiseUntilLanded(element);
  };

  const abandon = () => {
    stop();
    land();
    started = false;
  };

  const discard = () => {
    settle(api);
    started = false;
    if (!api.getPanel(panel.id)) return;
    const isUnchanged = samePanels(api, participantIds);
    animateLayout(api, () => {
      panel.close();
      if (!isUnchanged) return;
      // A tile made for this drag puts back the layout it was made in, every share as it was.
      if (options.before) api.fromJSON(withCurrentParams(options.before, api.toJSON()), { reuseExistingPanels: true });
      else if (treeAtStart) api.setTree(remove(treeAtStart, panel.id));
    });
  };

  const onDrop = (release: PointerEvent) => {
    if (ended || release.pointerId !== event.pointerId) return;
    if (!samePanels(api, participantIds)) return abandon();
    pointer = { x: release.clientX, y: release.clientY };
    const isTrashed = started && trash.hitTest(pointer);
    stop();
    if (isTrashed && options.discardOnCancel) return discard();
    if (isTrashed) {
      const step = withCurrentParams(options.before ?? participants, api.toJSON());
      document.body.classList.add(ACTIVE_CLASS);
      for (const id of tabsOf(dragged)) if (id !== panel.id) api.removePanel({ id });
      closeTile(api, panel, {
        before: step,
        settle: () => {
          settle(api);
          document.body.classList.remove(ACTIVE_CLASS);
        },
      });
      started = false;
      return;
    }
    // Read before the drop writes the tile's new place, which its floating offset does not count from.
    const releasedRect = rectOf(panel.element);
    // Read at the release itself: a quick drag may have drawn no frame over the drop.
    if (vacated && started) aimLanding(viewportNow());
    if (started && (vacated || tabZone)) {
      hasMoved = landing !== treeAtStart;
      animateLayout(api, () => api.setTree(landing), panel.id);
    } else if (started && revealedId && !hasMoved) animateLayout(api, () => api.setTree(treeAtStart), panel.id);
    const step = options.before ?? (hasMoved ? participants : null);
    if (step) recordStep(withCurrentParams(step, api.toJSON()));
    if (started) land(releasedRect);
  };

  const onCancel = () => {
    if (ended) return;
    stop();
    if (options.discardOnCancel) return discard();
    if (!started) return;
    // The tree is put back exactly as it was: an undo of a pending gesture, not a reconstruction.
    if ((hasMoved || vacated || revealedId || previewedZone) && treeAtStart && samePanels(api, participantIds)) animateLayout(api, () => api.setTree(treeAtStart));
    land();
  };

  const onKey = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopImmediatePropagation();
    onCancel();
  };

  layoutGestureState.active = true;
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onDrop);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("blur", onCancel);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("selectstart", preventSelection, true);
  return true;
}

/* ------------------------------ the corner gesture ------------------------------ */

/** Which corner of a tile a gesture started from. */
export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export const CORNERS: readonly Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

/** The outline of the widget a split will open, drawn until it is big enough to open. */
const SPLIT_GUIDE_CLASS = "dragon-split-guide";

const isLeft = (corner: Corner) => corner === "top-left" || corner === "bottom-left";
const isTop = (corner: Corner) => corner === "top-left" || corner === "top-right";

/**
 * The side the split opens on: the axis is the one the drag runs along, the
 * side is the corner's own — as in Blender, where pulling a corner inwards
 * leaves the new area against that corner.
 */
const edgeOfCorner = (corner: Corner, dx: number, dy: number): Edge =>
  Math.abs(dx) >= Math.abs(dy) ? (isLeft(corner) ? "left" : "right") : isTop(corner) ? "top" : "bottom";

/** The sash just past one side of a tile, found on the drawn geometry. */
export function sashPast(api: DragonApi, tile: Rect, dir: "row" | "col", side: "before" | "after" = "after"): Sash | null {
  const edge =
    dir === "row"
      ? side === "after"
        ? tile.left + tile.width
        : tile.left
      : side === "after"
        ? tile.top + tile.height
        : tile.top;
  const middle = dir === "row" ? tile.top + tile.height / 2 : tile.left + tile.width / 2;
  return (
    api.sashes.find((sash) => {
      if (sash.dir !== dir) return false;
      const at = dir === "row" ? sash.rect.left : sash.rect.top;
      if (Math.abs(at - edge) > api.metrics.gap + 1) return false;
      const from = dir === "row" ? sash.rect.top : sash.rect.left;
      const to = from + (dir === "row" ? sash.rect.height : sash.rect.width);
      return middle >= from && middle <= to;
    }) ?? null
  );
}

/**
 * Blender's corner drag, from all four corners: dragging a corner inwards splits the tile along the drag axis and
 * leaves the new widget against that corner, and Alt resizes the tile along
 * the corner's own two sides instead. A corner drag is a split, a header drag
 * is a move; they never compete for the same pixels.
 *
 * `newPanel` is what actually opens the widget — it adds it to the api at the
 * edge it is handed and returns its id — so the split never leaves a leaf in
 * the tree with no widget behind it.
 */
export function startCornerDrag(
  api: DragonApi,
  panelId: string,
  event: PointerEvent,
  newPanel: (edge: Edge) => string | null,
  corner: Corner = "bottom-right",
): boolean {
  if (layoutGestureState.active || event.button > 0 || api.hasMaximizedGroup()) return false;
  const treeAtStart = api.tree;
  if (!treeAtStart) return false;
  event.preventDefault();
  event.stopPropagation();

  const resizing = event.altKey;
  const start: Point = { x: event.clientX, y: event.clientY };
  const before = api.toJSON();
  const tile = layout(treeAtStart, api.container, api.metrics).rects[panelId];
  const rowSash = tile ? sashPast(api, tile, "row", isLeft(corner) ? "before" : "after") : null;
  const colSash = tile ? sashPast(api, tile, "col", isTop(corner) ? "before" : "after") : null;
  /** Where the sash the split made sits, so the boundary can be put under the pointer. */
  const centreOf = (sash: Sash) =>
    sash.dir === "row" ? sash.rect.left + sash.rect.width / 2 : sash.rect.top + sash.rect.height / 2;
  let split: { sash: Sash; tree: Node; at: number } | null = null;
  let addedId: string | null = null;
  let changed = false;

  const clearGuide = () => api.element?.querySelector(`:scope > .${SPLIT_GUIDE_CLASS}`)?.remove();

  /**
   * How far the widget the split opens would reach from the tile's edge to the
   * pointer. Until it reaches the minimum size nothing opens: a widget born at
   * its minimum would put its boundary away from the pointer.
   */
  const extentOf = (edge: Edge, at: Point) => {
    if (!tile) return Infinity;
    if (edge === "right") return tile.left + tile.width - at.x;
    if (edge === "left") return at.x - tile.left;
    if (edge === "bottom") return tile.top + tile.height - at.y;
    return at.y - tile.top;
  };

  /** The widget-to-be as an outline from the tile's edge to the pointer. */
  const drawGuide = (edge: Edge, at: Point) => {
    const host = api.element;
    if (!host || !tile) return;
    const extent = Math.max(0, extentOf(edge, at));
    const rect: Rect =
      edge === "right"
        ? { ...tile, left: tile.left + tile.width - extent, width: extent }
        : edge === "left"
          ? { ...tile, width: extent }
          : edge === "bottom"
            ? { ...tile, top: tile.top + tile.height - extent, height: extent }
            : { ...tile, height: extent };
    const guide = host.querySelector<HTMLElement>(`:scope > .${SPLIT_GUIDE_CLASS}`) ?? host.appendChild(document.createElement("div"));
    guide.className = SPLIT_GUIDE_CLASS;
    guide.style.left = `${rect.left}px`;
    guide.style.top = `${rect.top}px`;
    guide.style.width = `${rect.width}px`;
    guide.style.height = `${rect.height}px`;
  };

  const stop = () => {
    layoutGestureState.active = false;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("blur", onCancel);
    window.removeEventListener("keydown", onKey, true);
    document.body.classList.remove("dragon-resizing");
    liftShield();
    clearGuide();
  };

  const resize = (dx: number, dy: number) => {
    let tree = treeAtStart;
    if (rowSash) tree = resizeSash(tree, rowSash, dx, api.container, api.metrics);
    if (colSash) tree = resizeSash(tree, colSash, dy, api.container, api.metrics);
    api.setTree(tree);
    changed = true;
  };

  /** The split the drag asks for: made once, then sized by the sash it created. */
  const open = (dx: number, dy: number) => {
    const edge = edgeOfCorner(corner, dx, dy);
    const dir = edge === "left" || edge === "right" ? "row" : "col";
    const id = newPanel(edge);
    const grown = api.tree;
    if (!id || !grown || !leafIds(grown).includes(id)) return;
    addedId = id;
    changed = true;
    const rects = layout(grown, api.container, api.metrics).rects;
    const leading = edge === "left" || edge === "top" ? id : panelId;
    const sash = rects[leading] ? sashPast(api, rects[leading], dir) : null;
    split = sash ? { sash, tree: grown, at: centreOf(sash) } : null;
  };

  /** The pointer in the host's own coordinates, which is where the sashes live. */
  const inHost = (move: PointerEvent) => {
    const origin = api.viewport;
    return { x: move.clientX - origin.left, y: move.clientY - origin.top };
  };

  const onMove = (move: PointerEvent) => {
    if (move.pointerId !== event.pointerId) return;
    const dx = move.clientX - start.x;
    const dy = move.clientY - start.y;
    if (resizing) return resize(dx, dy);
    if (!hasDragStarted(start, { x: move.clientX, y: move.clientY })) return;
    const at = inHost(move);
    if (!split) {
      const edge = edgeOfCorner(corner, dx, dy);
      if (extentOf(edge, at) < api.metrics.min) return drawGuide(edge, at);
      clearGuide();
      open(dx, dy);
    }
    if (!split) return;
    // The boundary goes where the pointer is, not where the pointer has been:
    // the split follows the hand, and no drift can accumulate.
    const delta = (split.sash.dir === "row" ? at.x : at.y) - split.at;
    api.setTree(resizeSash(split.tree, split.sash, delta, api.container, api.metrics));
  };

  const onUp = () => {
    stop();
    if (changed) api.host.recordStep(before);
  };

  const onCancel = () => {
    stop();
    if (!changed) return;
    if (addedId) api.getPanel(addedId)?.api.close();
    api.setTree(treeAtStart);
  };

  const onKey = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopImmediatePropagation();
    onCancel();
  };

  layoutGestureState.active = true;
  document.body.classList.add("dragon-resizing");
  // The crosshair belongs to the whole gesture, not to the 14px it started in.
  const liftShield = shieldPage("crosshair");
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  // A window that loses focus mid-drag may never see the pointerup.
  window.addEventListener("blur", onCancel);
  window.addEventListener("keydown", onKey, true);
  return true;
}
