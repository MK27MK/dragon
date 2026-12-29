import type { DragonApi } from "./api";
import { axisOf, insert, insertAtRoot, isLeading, layout, remove, resizeSash, swap, tileOf, type Edge, type Node, type Sash } from "./tree";
import { sashPast } from "./drag";

/**
 * The tile next to another one across one of its edges, found on the drawn
 * geometry: the tree alone cannot say which tile of a nested column sits
 * beside a tall one. Null at the workspace's own edge.
 */
export function neighbour(api: DragonApi, id: string, edge: Edge): string | null {
  const tree = api.tree;
  if (!tree) return null;
  const { rects } = layout(tree, api.container, api.metrics);
  const from = rects[id];
  if (!from) return null;
  const step = api.metrics.gap + 2;
  const probe =
    edge === "left"
      ? { x: from.left - step, y: from.top + from.height / 2 }
      : edge === "right"
        ? { x: from.left + from.width + step, y: from.top + from.height / 2 }
        : edge === "top"
          ? { x: from.left + from.width / 2, y: from.top - step }
          : { x: from.left + from.width / 2, y: from.top + from.height + step };
  const hit = Object.entries(rects).find(
    ([other, rect]) => other !== id && probe.x >= rect.left && probe.x < rect.left + rect.width && probe.y >= rect.top && probe.y < rect.top + rect.height,
  );
  return hit?.[0] ?? null;
}

/** The tile moved one step in a direction: against its neighbour there, or against the workspace's edge. */
export function moved(api: DragonApi, id: string, edge: Edge): Node | null {
  const tree = api.tree;
  if (!tree) return null;
  const tile = tileOf(tree, id);
  const without = tile && remove(tree, tile);
  if (!without) return null;
  const target = neighbour(api, tile.id, edge);
  // Towards the neighbour means landing on its far side, as i3 moves a window.
  const landing: Edge = isLeading(edge) ? (axisOf(edge) === "row" ? "left" : "top") : axisOf(edge) === "row" ? "right" : "bottom";
  return target ? insert(without, target, landing, tile) : insertAtRoot(without, edge, tile);
}

/** The tile exchanged with its neighbour in a direction; the tree as it was when it has none. */
export function swapped(api: DragonApi, id: string, edge: Edge): Node | null {
  const tree = api.tree;
  const target = neighbour(api, id, edge);
  return tree && target ? swap(tree, id, target) : null;
}

/** The sash a tile grows against in a direction, and which way to push it. */
export function growth(api: DragonApi, id: string, edge: Edge, step: number): { sash: Sash; delta: number } | null {
  const tree = api.tree;
  if (!tree) return null;
  const rect = layout(tree, api.container, api.metrics).rects[id];
  if (!rect) return null;
  const dir = axisOf(edge);
  const past = sashPast(api, rect, dir);
  if (past) return { sash: past, delta: isLeading(edge) ? -step : step };
  // At the far side of its split the tile grows by pulling the sash before it.
  const before = api.sashes.find((sash) => {
    if (sash.dir !== dir) return false;
    const at = dir === "row" ? sash.rect.left + sash.rect.width : sash.rect.top + sash.rect.height;
    return Math.abs(at - (dir === "row" ? rect.left : rect.top)) <= api.metrics.gap + 1;
  });
  return before ? { sash: before, delta: isLeading(edge) ? step : -step } : null;
}

/** The tree after a tile grew by `step` pixels towards one edge. */
export function grown(api: DragonApi, id: string, edge: Edge, step: number): Node | null {
  const tree = api.tree;
  const push = growth(api, id, edge, step);
  return tree && push ? resizeSash(tree, push.sash, push.delta, api.container, api.metrics) : null;
}
