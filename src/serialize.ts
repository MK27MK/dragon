import { flatten, leaf, normalize, split, stack, tabsOf, type Dir, type Node, type WidgetId } from "./tree";
import type { Rect } from "./drop-target";

/**
 * Dragon reads and writes the layout document of dockview 5 (`toJSON()`): a
 * grid of leaves, each holding the widgets of one tile, and the widgets' params beside it.
 *
 * The grid alternates direction by depth from `orientation`, which is exactly
 * Dragon's own invariant — a split never has a child of its own direction — so
 * the two forms describe the same trees. Shares are written as pixels, as the
 * grid has always held them, and read back as fractions of their siblings'
 * sum, which is lossless for the geometry whatever the window was.
 */
export type Orientation = "HORIZONTAL" | "VERTICAL";

export type SerializedLeafData = { id?: string; views?: string[]; activeView?: string };

export type SerializedGridNode =
  | { type: "leaf"; data: SerializedLeafData; size?: number; visible?: boolean }
  | { type: "branch"; data: SerializedGridNode[]; size?: number; visible?: boolean };

export type SerializedPanel = {
  id: string;
  contentComponent?: string;
  tabComponent?: string;
  title?: string;
  params?: Record<string, unknown>;
  minimumWidth?: number;
  minimumHeight?: number;
};

export type SerializedLayout = {
  grid: { root: SerializedGridNode; width: number; height: number; orientation: Orientation };
  panels: Record<string, SerializedPanel>;
  activeGroup?: string;
};

export const dirOf = (orientation: Orientation): Dir => (orientation === "HORIZONTAL" ? "row" : "col");
export const orientationOf = (dir: Dir): Orientation => (dir === "row" ? "HORIZONTAL" : "VERTICAL");
const flip = (dir: Dir): Dir => (dir === "row" ? "col" : "row");

const isBranch = (node: SerializedGridNode): node is Extract<SerializedGridNode, { type: "branch" }> =>
  node.type === "branch" && Array.isArray(node.data);

/** The widgets a saved leaf held: its active view first. */
function viewsOf(data: SerializedLeafData): WidgetId[] {
  const views = (data.views ?? []).filter((view) => typeof view === "string");
  const active = data.activeView && views.includes(data.activeView) ? data.activeView : views[0];
  if (!active) return typeof data.id === "string" ? [data.id] : [];
  return [active, ...views.filter((view) => view !== active)];
}

/** A node of the saved grid as a Dragon subtree; null for a leaf that held no widget. */
function readNode(node: SerializedGridNode, dir: Dir, hasTabs: boolean): Node | null {
  if (!isBranch(node)) {
    const views = viewsOf(node.data ?? {});
    if (views.length === 0) return null;
    if (hasTabs && views.length > 1) return stack(node.data.views!.filter((view) => views.includes(view)), views[0]);
    // A workspace without tabs opens them as a column of tiles.
    return views.length === 1 ? leaf(views[0]) : split(flip(dir), views.map(leaf));
  }
  const kids: Node[] = [];
  const sizes: number[] = [];
  node.data.forEach((child) => {
    const kid = readNode(child, flip(dir), hasTabs);
    if (!kid) return;
    kids.push(kid);
    sizes.push(typeof child.size === "number" && child.size > 0 ? child.size : 1);
  });
  if (kids.length === 0) return null;
  return { t: "split", dir, kids, sizes: normalize(sizes) };
}

/** The saved layout's tree; null when it holds no widget. Without `hasTabs`, tabs become tiles of their own. */
export function readGrid(layout: SerializedLayout, hasTabs = false): Node | null {
  const root = readNode(layout.grid.root, dirOf(layout.grid.orientation), hasTabs);
  return root && flatten(root);
}

/**
 * The widget the saved layout had active. Dockview saved the active group's
 * own id ("2"), Dragon saves the widget's: a group id is read as the widget
 * that group showed.
 */
export function readActivePanel(layout: SerializedLayout): WidgetId | null {
  const active = layout.activeGroup;
  if (!active) return null;
  if (layout.panels[active]) return active;
  const find = (node: SerializedGridNode): WidgetId | null => {
    if (isBranch(node)) {
      for (const child of node.data) {
        const found = find(child);
        if (found) return found;
      }
      return null;
    }
    return node.data?.id === active ? (viewsOf(node.data)[0] ?? null) : null;
  };
  return find(layout.grid.root);
}

/** The ids of the widgets a saved layout holds, in the order they are laid out. */
export const readPanelIds = (layout: SerializedLayout): WidgetId[] => {
  const root = readGrid(layout);
  if (!root) return [];
  const out: WidgetId[] = [];
  const walk = (node: Node) => (node.t === "leaf" ? out.push(node.id) : node.kids.forEach(walk));
  walk(root);
  return out;
};

/** A tree as the saved grid holds it: shares in pixels of the box each node is drawn in. */
export function writeGrid(root: Node | null, container: Rect, gap: number): SerializedLayout["grid"] {
  const orientation = orientationOf(root?.t === "split" ? root.dir : "row");
  const write = (node: Node, box: Rect): SerializedGridNode => {
    if (node.t === "leaf") return { type: "leaf", data: { id: node.id, views: [...tabsOf(node)], activeView: node.id } };
    const row = node.dir === "row";
    const span = Math.max(0, (row ? box.width : box.height) - gap * (node.kids.length - 1));
    return {
      type: "branch",
      data: node.kids.map((kid, index) => {
        const length = span * node.sizes[index];
        const child: Rect = row
          ? { left: box.left, top: box.top, width: length, height: box.height }
          : { left: box.left, top: box.top, width: box.width, height: length };
        return { ...write(kid, child), size: length };
      }),
    };
  };
  const written = root ? write(root, container) : null;
  // The grid's root is always a branch, as dockview's has always been.
  const node: SerializedGridNode =
    written === null
      ? { type: "branch", data: [] }
      : written.type === "branch"
        ? written
        : { type: "branch", data: [{ ...written, size: container.width }] };
  return { root: node, width: container.width, height: container.height, orientation };
}

/**
 * The layout with the params each of its panels has in `current`: a layout
 * step restores which panels there are and where, while params are changes of
 * their own. A panel `current` lacks keeps the params it was
 * saved with.
 */
export function withCurrentParams(layout: SerializedLayout, current: SerializedLayout): SerializedLayout {
  return {
    ...layout,
    panels: Object.fromEntries(Object.entries(layout.panels).map(([id, saved]) =>
      [id, current.panels[id] ? { ...saved, params: current.panels[id].params } : saved])),
  };
}

/** Whether `ids` names exactly the widgets in `held`, in any order. */
export const sameWidgets = (held: ReadonlySet<string>, ids: readonly string[]): boolean =>
  ids.length === held.size && ids.every((id) => held.has(id));
