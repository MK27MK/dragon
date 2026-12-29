import type { Dir } from "./tree";

export type Rect = { left: number; top: number; width: number; height: number };
export type Point = { x: number; y: number };
export type Edge = "left" | "right" | "top" | "bottom";

// A tile is placed against an edge of another tile, or of the whole layout
// when tileId is null. `level` above 0 places it beside the tile's row or
// column instead, that many containers up.
export type Placement = { tileId: string | null; edge: Edge; level?: number };

/**
 * A region of the workspace and the drop it stands for. `placement` null
 * keeps the layout as it is: the dragged tile's own slot. `aim` names the
 * point the region is tested with: the pointer for the workspace's own edges,
 * which a hand reaches by pushing against them, the hand (`dragHand`) for
 * the tiles. The zones of one tile never overlap, nor do the workspace's.
 */
export type DropZone = { rect: Rect; placement: Placement | null; aim: "pointer" | "hand" };

/**
 * A tile as the user sees it during the drag, the dragged one's slot included.
 * `dir`: the direction of the split the tile sits in once the dragged tile is
 * taken out. `levels`: how many containers share each edge (see `containersAt`).
 */
export type Tile = {
  id: string;
  rect: Rect;
  dir: Dir;
  levels?: Partial<Record<Edge, number>>;
};

/** The share of a tile's size each edge across its split takes. */
const CROSS_BAND = 0.25;
/** No zone is thinner than this, on a tile at least three times its size: a sliver is where a tremor flips the layout. */
export const MIN_ZONE = 32;
/** Each container sharing a tile's edge takes a strip this deep of the edge's zone, the outermost container first. */
export const CONTAINER_STRIP = MIN_ZONE;
/** How far the hand point hangs from the pointer, at most, on each axis. */
const HAND_REACH = 120;
/** How far past the workspace a root zone reaches: a pointer pushed out of the workspace still pushes against its edge. */
const BEYOND = 100_000;

const contains = (rect: Rect, { x, y }: Point) =>
  x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height;

export const inflate = (rect: Rect, by: number): Rect => ({
  left: rect.left - by,
  top: rect.top - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
});

export function isInside(zone: DropZone, pointer: Point, hand: Point, margin = 0): boolean {
  return contains(inflate(zone.rect, margin), zone.aim === "pointer" ? pointer : hand);
}

/**
 * The point a drag aims with: the tile's centre as it hangs from the pointer,
 * but never further from the hand than HAND_REACH. A tall tile held by its
 * header aims where it is held, not halfway down the screen.
 */
export function dragHand(start: Point, tileAtStart: Rect, pointer: Point): Point {
  const reach = (offset: number) => Math.max(-HAND_REACH, Math.min(HAND_REACH, offset));
  return {
    x: pointer.x + reach(tileAtStart.left + tileAtStart.width / 2 - start.x),
    y: pointer.y + reach(tileAtStart.top + tileAtStart.height / 2 - start.y),
  };
}

const right = (rect: Rect) => rect.left + rect.width;
const bottom = (rect: Rect) => rect.top + rect.height;

/** The part of `rect` within `depth` of its `edge`, and the rest. */
function cut(rect: Rect, edge: Edge, depth: number): [Rect, Rect] {
  if (edge === "left") return [{ ...rect, width: depth }, { ...rect, left: rect.left + depth, width: rect.width - depth }];
  if (edge === "right") return [{ ...rect, left: right(rect) - depth, width: depth }, { ...rect, width: rect.width - depth }];
  if (edge === "top") return [{ ...rect, height: depth }, { ...rect, top: rect.top + depth, height: rect.height - depth }];
  return [{ ...rect, top: bottom(rect) - depth, height: depth }, { ...rect, height: rect.height - depth }];
}

/**
 * The zones of one edge of a tile: the container strips nearest the edge, the
 * outermost container first, as many as leave the tile itself half the depth,
 * then the tile.
 */
function edgeZones(tile: Tile, edge: Edge, region: Rect): DropZone[] {
  const depth = edge === "left" || edge === "right" ? region.width : region.height;
  const nOfStrips = Math.min(tile.levels?.[edge] ?? 0, Math.floor(depth / 2 / CONTAINER_STRIP));
  const zones: DropZone[] = [];
  let rest = region;
  for (let strip = 0; strip < nOfStrips; strip++) {
    const [outer, inner] = cut(rest, edge, CONTAINER_STRIP);
    zones.push({ rect: outer, placement: { tileId: tile.id, edge, level: (tile.levels?.[edge] ?? 0) - strip }, aim: "hand" });
    rest = inner;
  }
  zones.push({ rect: rest, placement: { tileId: tile.id, edge }, aim: "hand" });
  return zones;
}

/**
 * A tile's zones, which partition it: the two edges across its split take a
 * band each (a quarter of the tile, never thinner than MIN_ZONE nor thicker
 * than a third), the two along it the halves of the rest. Along its split a
 * drop places the tile beside the target in the same row or column, which is
 * the usual move; across it, a drop splits the target.
 */
function tileZones(tile: Tile): DropZone[] {
  const { rect } = tile;
  const isRow = tile.dir === "row";
  const across = isRow ? rect.height : rect.width;
  const band = Math.min(Math.max(CROSS_BAND * across, MIN_ZONE), across / 3);
  const [leading, trailing]: [Edge, Edge] = isRow ? ["top", "bottom"] : ["left", "right"];
  const [first, afterFirst] = cut(rect, leading, band);
  const [last, middle] = cut(afterFirst, trailing, band);
  const [before, after]: [Edge, Edge] = isRow ? ["left", "right"] : ["top", "bottom"];
  const half = (isRow ? middle.width : middle.height) / 2;
  const [start, end] = cut(middle, before, half);
  return [
    ...edgeZones(tile, leading, first),
    ...edgeZones(tile, trailing, last),
    ...edgeZones(tile, before, start),
    ...edgeZones(tile, after, end),
  ];
}

/**
 * The workspace's own edges, tested with the pointer: a band `rootBand` deep
 * inside each edge, reaching out past it, without the corners, where two
 * edges would compete. An edge the drag started next to only takes the band
 * the pointer has pushed towards it, half a band at least, so a drag that
 * starts from a header against the top does not land at the top.
 */
function rootZones(container: Rect, start: Point, rootBand: number): DropZone[] {
  const startDistance: Record<Edge, number> = {
    left: start.x - container.left,
    right: right(container) - start.x,
    top: start.y - container.top,
    bottom: bottom(container) - start.y,
  };
  const depth = (edge: Edge) => Math.max(0, Math.min(rootBand, startDistance[edge] - rootBand / 2));
  const along = (low: number, high: number) => ({ low: low + rootBand, size: Math.max(0, high - low - 2 * rootBand) });
  const columns = along(container.left, right(container));
  const rows = along(container.top, bottom(container));
  const zones: DropZone[] = [
    { edge: "top" as Edge, rect: { left: columns.low, top: container.top - BEYOND, width: columns.size, height: BEYOND + depth("top") } },
    { edge: "bottom" as Edge, rect: { left: columns.low, top: bottom(container) - depth("bottom"), width: columns.size, height: BEYOND + depth("bottom") } },
    { edge: "left" as Edge, rect: { left: container.left - BEYOND, top: rows.low, width: BEYOND + depth("left"), height: rows.size } },
    { edge: "right" as Edge, rect: { left: right(container) - depth("right"), top: rows.low, width: BEYOND + depth("right"), height: rows.size } },
  ].map(({ edge, rect }) => ({ rect, placement: { tileId: null, edge }, aim: "pointer" as const }));
  return zones.filter(({ rect }) => rect.width > 0 && rect.height > 0);
}

type DropQuery = {
  /** The tiles as seen, the dragged one's slot included. */
  tiles: readonly Tile[];
  draggedId: string;
  container: Rect;
  start: Point;
  rootBand: number;
};

/** Every zone of a drag, the workspace's edges first: they win over the tile under the hand. */
export function dropZones({ tiles, draggedId, container, start, rootBand }: DropQuery): DropZone[] {
  return [
    ...rootZones(container, start, rootBand),
    ...tiles.flatMap((tile): DropZone[] =>
      tile.id === draggedId ? [{ rect: tile.rect, placement: null, aim: "hand" }] : tileZones(tile),
    ),
  ];
}

/** The zone the aim is in: a workspace edge under the pointer, else the tile zone under the hand; null in a corner or outside. */
export function zoneAt(zones: readonly DropZone[], pointer: Point, hand: Point): DropZone | null {
  return zones.find((zone) => isInside(zone, pointer, hand)) ?? null;
}
