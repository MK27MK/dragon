import type { Edge, Rect } from "./drop-target";

export type { Edge, Rect };

/**
 * Dragon's layout: a binary space partition of tiles. A leaf is a tile, which
 * shows one widget; a split lays its children along one axis, each taking a
 * fraction of the span. Fractions, never pixels, so a window resize, a gap
 * change and a restore are lossless.
 */
export type WidgetId = string;

export type Dir = "row" | "col";

export type Leaf = {
  t: "leaf";
  /** The widget the tile shows, which names the tile. */
  id: WidgetId;
  /** The widgets of a tile with tabs, `id` among them, in the order of the tabs. Missing on a tile of one widget. */
  widgets?: readonly WidgetId[];
};

export type Node = Leaf | { t: "split"; dir: Dir; kids: readonly Node[]; sizes: readonly number[] };

/** How a tree becomes rectangles: the space between tiles and the smallest a tile may be, both in pixels. */
export type Metrics = { gap: number; min: number };

export const METRICS: Metrics = { gap: 5, min: 90 };

/** Where a node sits in the tree: the child index at each level, from the root. */
export type Path = readonly number[];

/** A draggable edge between two children of one split. */
export type Sash = { path: Path; index: number; dir: Dir; rect: Rect };

export const leaf = (id: WidgetId): Leaf => ({ t: "leaf", id });

/** A tile of `widgets` as tabs, showing `id`. */
export const stack = (widgets: readonly WidgetId[], id: WidgetId = widgets[0]): Leaf => (widgets.length > 1 ? { t: "leaf", id, widgets } : leaf(id));

/** The widgets of a tile, in the order of its tabs. */
export const tabsOf = (tile: Leaf): readonly WidgetId[] => tile.widgets ?? [tile.id];

const asLeaf = (moved: WidgetId | Leaf): Leaf => (typeof moved === "string" ? leaf(moved) : moved);

const holds = (node: Node, id: WidgetId): boolean => node.t === "leaf" && tabsOf(node).includes(id);

export const isRow = (dir: Dir) => dir === "row";

export const axisOf = (edge: Edge): Dir => (edge === "left" || edge === "right" ? "row" : "col");

export const isLeading = (edge: Edge) => edge === "left" || edge === "top";

/** Sizes scaled to sum to 1; an all-zero list becomes equal shares. */
export function normalize(sizes: readonly number[]): number[] {
  const total = sizes.reduce((sum, size) => sum + Math.max(0, size), 0);
  if (total <= 0) return sizes.map(() => 1 / Math.max(1, sizes.length));
  // Already normal: dividing would only shake the last bits, so a canonical tree stays itself.
  if (Math.abs(total - 1) < 1e-12 && sizes.every((size) => size >= 0)) return [...sizes];
  return sizes.map((size) => Math.max(0, size) / total);
}

export function split(dir: Dir, kids: readonly Node[], sizes?: readonly number[]): Node {
  return { t: "split", dir, kids, sizes: normalize(sizes ?? kids.map(() => 1)) };
}

/**
 * The canonical form of a tree, after i3's `tree_flatten`: a split never has
 * one child, and a split never has a child of its own direction. One
 * arrangement therefore has exactly one tree, which is what makes "no
 * unrelated tile moves" a property rather than a hope.
 */
export function flatten(node: Node): Node {
  if (node.t === "leaf") return node;
  const kids: Node[] = [];
  const sizes: number[] = [];
  node.kids.forEach((child, index) => {
    const flat = flatten(child);
    if (flat.t === "split" && flat.dir === node.dir) {
      flat.kids.forEach((grandchild, inner) => {
        kids.push(grandchild);
        sizes.push(node.sizes[index] * flat.sizes[inner]);
      });
    } else {
      kids.push(flat);
      sizes.push(node.sizes[index]);
    }
  });
  if (kids.length === 1) return kids[0];
  return { t: "split", dir: node.dir, kids, sizes: normalize(sizes) };
}

/** The tiles of a tree, in the order they are laid out. */
export const tilesOf = (node: Node): Leaf[] => (node.t === "leaf" ? [node] : node.kids.flatMap(tilesOf));

/** The widget each tile shows. `widgetIds` has the ones behind another tab too. */
export const leafIds = (node: Node): WidgetId[] => tilesOf(node).map(({ id }) => id);

export const widgetIds = (node: Node): WidgetId[] => tilesOf(node).flatMap(tabsOf);

/** The tile that holds a widget, shown or behind another tab. */
export const tileOf = (node: Node | null, id: WidgetId): Leaf | undefined => (node ? tilesOf(node).find((tile) => holds(tile, id)) : undefined);

export const hasLeaf = (node: Node, id: WidgetId): boolean => tileOf(node, id) !== undefined;

/** The direction of the split a tile sits in; the root's own direction when it is the only tile. */
export function parentDirOf(node: Node, id: WidgetId, fallback: Dir = "row"): Dir {
  if (node.t === "leaf") return fallback;
  if (node.kids.some((kid) => holds(kid, id))) return node.dir;
  for (const kid of node.kids) if (hasLeaf(kid, id)) return parentDirOf(kid, id, node.dir);
  return fallback;
}

/**
 * Whether two trees lay the same tiles out in the same places, whatever their
 * shares. Because a tree is canonical, this is exactly "the same
 * arrangement" — which is how a gesture knows it would change nothing and so
 * must leave every share alone.
 */
export function sameArrangement(a: Node | null, b: Node | null): boolean {
  if (!a || !b) return a === b;
  if (a.t === "leaf" || b.t === "leaf") return a.t === "leaf" && b.t === "leaf" && a.id === b.id && tabsOf(a).join("\n") === tabsOf(b).join("\n");
  if (a.dir !== b.dir || a.kids.length !== b.kids.length) return false;
  return a.kids.every((kid, index) => sameArrangement(kid, b.kids[index]));
}

/** The node a path leads to, or null when the path leaves the tree. */
export function nodeAt(node: Node, path: Path): Node | null {
  let current: Node = node;
  for (const index of path) {
    if (current.t !== "split" || !current.kids[index]) return null;
    current = current.kids[index];
  }
  return current;
}

/** `node` with the node at `path` replaced by `make`'s result; null removes it. */
export function replaceAt(node: Node, path: Path, make: (found: Node) => Node): Node {
  if (path.length === 0) return make(node);
  if (node.t !== "split") return node;
  const [index, ...rest] = path;
  if (!node.kids[index]) return node;
  const kids = [...node.kids];
  kids[index] = replaceAt(kids[index], rest, make);
  return { t: "split", dir: node.dir, kids, sizes: [...node.sizes] };
}

/** The nodes from the root down to the tile of `id`, the tile last; empty when it is not in the tree. */
export function pathOf(root: Node, id: WidgetId): Node[] {
  if (root.t === "leaf") return holds(root, id) ? [root] : [];
  for (const kid of root.kids) {
    const below = pathOf(kid, id);
    if (below.length) return [root, ...below];
  }
  return [];
}

/**
 * The containers a drop against leaf `id`'s `edge` can stand beside instead
 * of the leaf, nearest first: each ancestor that shares that edge and sits in
 * a split along the edge's axis. Empty when the edge is the workspace's own,
 * whose band already reaches the whole layout.
 */
export function containersAt(root: Node, id: WidgetId, edge: Edge): Node[] {
  const path = pathOf(root, id);
  const dir = axisOf(edge);
  const containers: Node[] = [];
  for (let index = path.length - 1; index > 0; index--) {
    const child = path[index];
    const parent = path[index - 1];
    if (parent.t !== "split" || parent.dir !== dir) continue;
    if (index < path.length - 1) containers.push(child);
    const at = parent.kids.indexOf(child);
    if (at !== (isLeading(edge) ? 0 : parent.kids.length - 1)) return containers;
  }
  return [];
}

/* ----------------------------------- operations ---------------------------------- */

/**
 * `moved`, a widget or a tile with its tabs, placed against one edge of the
 * tile of `targetId`. When the target's split already runs along the edge's
 * axis the tile becomes its sibling, taking half of the target's share;
 * otherwise the target is replaced by a split of the two. Nothing outside the
 * target's share moves. With `level` above 0 the target is the container
 * `containersAt` gives at that depth, the leaf's row or column.
 */
export function insert(root: Node, targetId: WidgetId, edge: Edge, moved: WidgetId | Leaf, level = 0): Node {
  const tile = asLeaf(moved);
  const dir = axisOf(edge);
  const lead = isLeading(edge);
  const containers = containersAt(root, targetId, edge);
  const target = (level > 0 ? containers[Math.min(level, containers.length) - 1] : undefined) ?? pathOf(root, targetId).at(-1);
  const place = (node: Node): Node => {
    if (node === target) return split(dir, lead ? [tile, node] : [node, tile], [0.5, 0.5]);
    if (node.t === "leaf") return node;
    const index = node.kids.indexOf(target!);
    if (index >= 0 && node.dir === dir) {
      const kids = [...node.kids];
      const sizes = [...node.sizes];
      const half = sizes[index] / 2;
      sizes[index] = half;
      const at = lead ? index : index + 1;
      kids.splice(at, 0, tile);
      sizes.splice(at, 0, half);
      return { t: "split", dir: node.dir, kids, sizes };
    }
    return { t: "split", dir: node.dir, sizes: [...node.sizes], kids: node.kids.map(place) };
  };
  return flatten(place(root));
}

/** `moved`, a widget or a tile with its tabs, placed against one edge of the whole workspace, taking `share` of it. */
export function insertAtRoot(root: Node | null, edge: Edge, moved: WidgetId | Leaf, share = 0.3): Node {
  const tile = asLeaf(moved);
  if (!root) return tile;
  const lead = isLeading(edge);
  const kids = lead ? [tile, root] : [root, tile];
  const sizes = lead ? [share, 1 - share] : [1 - share, share];
  return flatten(split(axisOf(edge), kids, sizes));
}

/** The tree with each tile replaced by `change`'s result. */
function mapTiles(node: Node, change: (tile: Leaf) => Leaf): Node {
  return node.t === "leaf" ? change(node) : { t: "split", dir: node.dir, kids: node.kids.map((kid) => mapTiles(kid, change)), sizes: [...node.sizes] };
}

/** `moved` as tabs of the tile of `targetId`, before its tab number `index`, or at the end when `index` is missing. The tile shows `moved`. */
export function insertTab(root: Node, targetId: WidgetId, moved: WidgetId | Leaf, index?: number): Node {
  const movedTile = asLeaf(moved);
  return mapTiles(root, (tile) => {
    if (!holds(tile, targetId)) return tile;
    const widgets = [...tabsOf(tile)];
    widgets.splice(index ?? widgets.length, 0, ...tabsOf(movedTile));
    return stack(widgets, movedTile.id);
  });
}

/** The tree with `id` in front in its tile; the same tree when it already is, or when no tile holds it. */
export function showTab(root: Node, id: WidgetId): Node {
  const target = tileOf(root, id);
  return !target || target.id === id ? root : mapTiles(root, (tile) => (tile === target ? stack(tabsOf(tile), id) : tile));
}

/**
 * The tree without `moved`, a widget or a tile with its tabs. A tile left with
 * other tabs shows the next one, or the last; the share of a tile left with
 * none goes to its siblings in proportion — i3's rule — and the tree flattens.
 */
export function remove(root: Node, moved: WidgetId | Leaf): Node | null {
  if (root.t === "leaf") {
    const movedWidgets = tabsOf(asLeaf(moved));
    const tabs = tabsOf(root);
    const remainingTabs = tabs.filter((id) => !movedWidgets.includes(id));
    if (remainingTabs.length === tabs.length) return root;
    if (remainingTabs.length === 0) return null;
    return stack(remainingTabs, tabs.slice(tabs.indexOf(root.id)).find((id) => remainingTabs.includes(id)) ?? remainingTabs.at(-1));
  }
  const kids: Node[] = [];
  const sizes: number[] = [];
  root.kids.forEach((kid, index) => {
    const kept = remove(kid, moved);
    if (!kept) return;
    kids.push(kept);
    sizes.push(root.sizes[index]);
  });
  if (kids.length === 0) return null;
  return flatten({ t: "split", dir: root.dir, kids, sizes: normalize(sizes) });
}

/** The tiles of two widgets exchanged. Geometry untouched: the only rearrangement provably free of side effects. */
export function swap(root: Node, a: WidgetId, b: WidgetId): Node {
  const [first, second] = [tileOf(root, a), tileOf(root, b)];
  if (!first || !second || first === second) return root;
  return flatten(mapTiles(root, (tile) => (tile === first ? second : tile === second ? first : tile)));
}

/**
 * The tile of `id` moved beside its sibling, the tile of `targetId`, in the split they share along
 * `edge`'s axis, every tile keeping its own share: a reorder changes the order
 * and nothing else. Null when the two are not siblings along that axis.
 */
export function reorder(root: Node, id: WidgetId, targetId: WidgetId, edge: Edge): Node | null {
  if (root.t === "leaf") return null;
  const indexOf = (leafId: WidgetId, kids: readonly Node[]) => kids.findIndex((kid) => holds(kid, leafId));
  const from = indexOf(id, root.kids);
  if (from >= 0 && indexOf(targetId, root.kids) >= 0) {
    if (root.dir !== axisOf(edge) || id === targetId) return null;
    const kids = [...root.kids];
    const sizes = [...root.sizes];
    const [moved] = kids.splice(from, 1);
    const [share] = sizes.splice(from, 1);
    const at = indexOf(targetId, kids) + (isLeading(edge) ? 0 : 1);
    kids.splice(at, 0, moved);
    sizes.splice(at, 0, share);
    return { t: "split", dir: root.dir, kids, sizes };
  }
  for (const [index, kid] of root.kids.entries()) {
    const reordered = reorder(kid, id, targetId, edge);
    if (reordered) return { ...root, kids: root.kids.with(index, reordered), sizes: [...root.sizes] };
  }
  return null;
}

/* ------------------------------------ geometry ----------------------------------- */

/**
 * The smallest a subtree can be along `dir`: the sum of its children's
 * minimums for a split of the same direction, gaps included, and the largest
 * of them for a cross split.
 */
export function minSpan(node: Node, dir: Dir, metrics: Metrics = METRICS): number {
  if (node.t === "leaf") return metrics.min;
  const kids = node.kids.map((kid) => minSpan(kid, dir, metrics));
  if (node.dir !== dir) return Math.max(...kids);
  return kids.reduce((sum, span) => sum + span, 0) + metrics.gap * (node.kids.length - 1);
}

export type Layout = { rects: Record<WidgetId, Rect>; sashes: Sash[] };

/** Fractions to pixels: the gaps come out of the span, then each child takes its share of the rest. */
export function layout(node: Node, rect: Rect, metrics: Metrics = METRICS): Layout {
  const rects: Record<WidgetId, Rect> = {};
  const sashes: Sash[] = [];
  const walk = (current: Node, box: Rect, path: Path) => {
    if (current.t === "leaf") {
      rects[current.id] = box;
      return;
    }
    const row = isRow(current.dir);
    const span = Math.max(0, (row ? box.width : box.height) - metrics.gap * (current.kids.length - 1));
    let at = row ? box.left : box.top;
    current.kids.forEach((kid, index) => {
      const length = span * current.sizes[index];
      const child: Rect = row
        ? { left: at, top: box.top, width: length, height: box.height }
        : { left: box.left, top: at, width: box.width, height: length };
      walk(kid, child, [...path, index]);
      at += length;
      if (index < current.kids.length - 1) {
        sashes.push({
          path,
          index,
          dir: current.dir,
          rect: row
            ? { left: at, top: box.top, width: metrics.gap, height: box.height }
            : { left: box.left, top: at, width: box.width, height: metrics.gap },
        });
        at += metrics.gap;
      }
    });
  };
  walk(node, rect, []);
  return { rects, sashes };
}

/** The box a node is drawn in. */
export function rectAt(root: Node, path: Path, container: Rect, metrics: Metrics = METRICS): Rect {
  let node = root;
  let box = container;
  for (const index of path) {
    if (node.t !== "split" || !node.kids[index]) return box;
    const row = isRow(node.dir);
    const span = Math.max(0, (row ? box.width : box.height) - metrics.gap * (node.kids.length - 1));
    let at = row ? box.left : box.top;
    for (let i = 0; i < index; i += 1) at += span * node.sizes[i] + metrics.gap;
    const length = span * node.sizes[index];
    box = row
      ? { left: at, top: box.top, width: length, height: box.height }
      : { left: box.left, top: at, width: box.width, height: length };
    node = node.kids[index];
  }
  return box;
}

/**
 * The sizes of one split after its `index`th sash moved by `delta` fractions.
 * The shrinking side gives up its slack tile by tile: when the first neighbour
 * reaches its minimum the rest of the push carries on to the tile behind it,
 * and so on down the row. The gesture stops only when the whole row is at
 * minimum — a neighbour at its minimum is never a wall.
 */
export function give(sizes: readonly number[], mins: readonly number[], index: number, delta: number): number[] {
  const next = [...sizes];
  const order =
    delta > 0
      ? next.map((_, i) => i).slice(index + 1)
      : next
          .map((_, i) => i)
          .slice(0, index + 1)
          .reverse();
  let need = Math.abs(delta);
  for (const i of order) {
    if (need <= 1e-9) break;
    const slack = Math.max(0, next[i] - mins[i]);
    const take = Math.min(slack, need);
    next[i] -= take;
    need -= take;
  }
  const given = Math.abs(delta) - need;
  next[delta > 0 ? index : index + 1] += given;
  return normalize(next);
}

/** The tree after a sash moved by `deltaPx`; the tree as it was when the push had nowhere to go. */
export function resizeSash(
  root: Node,
  { path, index }: Pick<Sash, "path" | "index">,
  deltaPx: number,
  container: Rect,
  metrics: Metrics = METRICS,
): Node {
  const node = nodeAt(root, path);
  if (!node || node.t !== "split") return root;
  const box = rectAt(root, path, container, metrics);
  const span = Math.max(0, (isRow(node.dir) ? box.width : box.height) - metrics.gap * (node.kids.length - 1));
  if (span <= 0) return root;
  const mins = node.kids.map((kid) => minSpan(kid, node.dir, metrics) / span);
  const sizes = give(node.sizes, mins, index, deltaPx / span);
  return replaceAt(root, path, (found) =>
    found.t === "split" ? { t: "split", dir: found.dir, kids: found.kids, sizes } : found,
  );
}

/** Whether every tile would still fit after a change: the root's own minimum along both axes. */
/** The tree with every split's children sharing it equally. */
export function equalize(node: Node): Node {
  if (node.t === "leaf") return node;
  return { t: "split", dir: node.dir, kids: node.kids.map(equalize), sizes: node.kids.map(() => 1 / node.kids.length) };
}

export const fits = (node: Node, container: Rect, metrics: Metrics = METRICS): boolean =>
  minSpan(node, "row", metrics) <= container.width && minSpan(node, "col", metrics) <= container.height;
