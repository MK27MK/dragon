import { Emitter, type Disposable, type Event } from "./events";
import {
  flatten,
  hasLeaf,
  insert,
  insertAtRoot,
  insertTab,
  layout,
  leaf,
  leafIds,
  METRICS,
  remove,
  resizeSash,
  sameArrangement,
  showTab,
  tabsOf,
  tileOf,
  tilesOf,
  widgetIds,
  type Edge,
  type Metrics,
  type Node,
  type Rect,
  type Sash,
} from "./tree";
import type { Point } from "./drop-target";
import { readActivePanel, readGrid, writeGrid, type SerializedLayout, type SerializedPanel } from "./serialize";

export type { SerializedLayout, SerializedPanel };
export type { Disposable, Event };

/**
 * Where a new widget goes: beside a widget, or against one edge of the whole workspace. `within`
 * makes it a tab of the widget's tile, before the tab number `index`; without the host's `hasTabs` it
 * goes to the right.
 */
export type Direction = "left" | "right" | "above" | "below" | "within";

export type AddPanelOptions = {
  id: string;
  component: string;
  tabComponent?: string;
  title?: string;
  params?: Record<string, unknown>;
  position?: { referencePanel?: string; direction?: Direction; index?: number };
  inactive?: boolean;
};

/** A tile drag's trash: a target outside the layout where a dropped tile is closed. */
export type TileTrash = {
  get: () => { over: boolean } | null;
  begin: (panelId: string) => void;
  /** Whether `point` is over the trash, as the drag moves. */
  move: (point: Point) => boolean;
  hitTest: (point: Point) => boolean;
  end: () => void;
};

/**
 * What Dragon's gestures hand to the app they run in: Dragon keeps no history
 * and has no trash of its own.
 */
export type DragonHost = {
  /** A finished gesture's undo step: the layout as it was before it. */
  recordStep: (before: SerializedLayout) => void;
  trash: TileTrash;
  /** Closes a tile dropped on the trash; `settle` puts the lifted tile away as it closes. */
  closeTile: (api: DragonApi, panel: DragonPanelApi, options: { before: SerializedLayout; settle: () => void }) => void;
  /** Whether a held tile shows the slot it will land in, read as a drag starts. */
  showsDropPreview: () => boolean;
  /** What other tiles do while one is dragged (see `DragMode`), read as the drag starts. A host without it gets `standard`. */
  dragMode?: () => DragMode;
  /**
   * Whether a tile can hold several widgets as tabs, off without it. A workspace without tabs opens
   * the tabs of a saved layout as tiles of their own.
   */
  hasTabs?: boolean;
};

/**
 * `standard`: the held tile leaves the layout, the others fill its space, and a drop preview shows
 * where it will land; the others make room only on release.
 * `live-reflow`: the held tile keeps a place in the layout, which moves as the drag aims elsewhere.
 */
export type DragMode = "standard" | "live-reflow";

const NO_TRASH: TileTrash = { get: () => null, begin: () => {}, move: () => false, hitTest: () => false, end: () => {} };

/** A host with no history, no trash and no drop preview. */
export const NO_HOST: DragonHost = {
  recordStep: () => {},
  trash: NO_TRASH,
  closeTile: (_api, panel, { settle }) => {
    panel.close();
    settle();
  },
  showsDropPreview: () => false,
};

/** Where `moveTo` puts a widget: beside `referencePanel` or as its tab, or against an edge of the whole workspace. */
export type MoveToOptions = { referencePanel?: string; position?: Direction | Edge; index?: number };

export const edgeOfDirection = (direction: Direction | Edge | undefined): Edge =>
  direction === "above" || direction === "top"
    ? "top"
    : direction === "below" || direction === "bottom"
      ? "bottom"
      : direction === "left"
        ? "left"
        : "right";

/* ---------------------------------- the widget ---------------------------------- */

/** A widget's own api: what the widget and its header hold. */
export class DragonPanelApi {
  readonly #parametersChanged = new Emitter<Record<string, unknown>>();
  readonly #activeChanged = new Emitter<{ isActive: boolean }>();

  constructor(
    private readonly panel: DragonPanel,
    readonly containerApi: DragonApi,
  ) {}

  get id(): string {
    return this.panel.id;
  }

  get component(): string {
    return this.panel.component;
  }

  get title(): string | undefined {
    return this.panel.title;
  }

  get params(): Record<string, unknown> {
    return this.panel.params;
  }

  /** The widget's tile; see `DragonPanel.element`. */
  get element(): HTMLElement {
    return this.panel.element;
  }

  get isActive(): boolean {
    return this.containerApi.activePanel?.id === this.panel.id;
  }

  /** A widget is shown unless it is behind another tab, or another widget is maximized over it. */
  get isVisible(): boolean {
    const { maximizedId, tree } = this.containerApi;
    return maximizedId === null ? (tileOf(tree, this.panel.id)?.id ?? this.panel.id) === this.panel.id : maximizedId === this.panel.id;
  }

  readonly onDidParametersChange: Event<Record<string, unknown>> = this.#parametersChanged.event;
  readonly onDidActiveChange: Event<{ isActive: boolean }> = this.#activeChanged.event;

  getParameters<T = Record<string, unknown>>(): T {
    return this.panel.params as T;
  }

  /** Merges `params` into the widget's own: a key given as undefined is cleared. */
  updateParameters(params: Record<string, unknown>): void {
    this.panel.params = { ...this.panel.params, ...params };
    this.#parametersChanged.fire(this.panel.params);
    this.containerApi.notifyParams();
  }

  setTitle(title: string): void {
    this.panel.title = title;
    this.containerApi.notifyRender();
  }

  setActive(): void {
    this.containerApi.setActivePanel(this.panel.id);
  }

  close(): void {
    this.containerApi.removePanel(this.panel);
  }

  moveTo(options: MoveToOptions): void {
    this.containerApi.movePanel(this.panel.id, options);
  }

  maximize(): void {
    this.containerApi.maximize(this.panel.id);
  }

  isMaximized(): boolean {
    return this.containerApi.maximizedId === this.panel.id;
  }

  exitMaximized(): void {
    if (this.isMaximized()) this.containerApi.maximize(null);
  }

  /** Fired by the api when the active widget or the maximized one changes. */
  notifyActive(isActive: boolean): void {
    this.#activeChanged.fire({ isActive });
  }

}

/** Every widget object gets its own; see `DragonPanel.mountKey`. */
let nextMountKey = 0;

/** One widget of the workspace. It has a tile element of its own, hidden while the widget is behind another tab. */
export class DragonPanel {
  readonly api: DragonPanelApi;
  /** Stands in for the tile's element until React mounts it, so callers never see null. */
  readonly placeholder: HTMLElement;
  /** The tile React mounted, null until it does. */
  mounted: HTMLElement | null = null;
  title: string | undefined;
  params: Record<string, unknown>;
  /**
   * Unique to this object, so React keys a new tile whenever the widget is
   * rebuilt: a layout restored without reusing its panels, or a widget removed
   * and added back with the same id in the same tick.
   */
  readonly mountKey = nextMountKey++;
  readonly tabComponent: string | undefined;

  constructor(
    readonly id: string,
    readonly component: string,
    containerApi: DragonApi,
    options: { title?: string; params?: Record<string, unknown>; tabComponent?: string } = {},
  ) {
    this.title = options.title;
    this.tabComponent = options.tabComponent;
    this.params = { ...(options.params ?? {}) };
    this.api = new DragonPanelApi(this, containerApi);
    this.placeholder = typeof document === "undefined" ? ({} as HTMLElement) : document.createElement("div");
  }

  /** The widget's tile, mounted by `DragonReact`; a detached stand-in before it mounts. */
  get element(): HTMLElement {
    return this.mounted ?? this.placeholder;
  }

  focus(): void {
    this.mounted?.querySelector<HTMLElement>(":scope > .dragon-body")?.focus();
  }

  toJSON(): SerializedPanel {
    return {
      id: this.id,
      contentComponent: this.component,
      ...(this.tabComponent && { tabComponent: this.tabComponent }),
      ...(this.title !== undefined && { title: this.title }),
      ...(Object.keys(this.params).length > 0 && { params: this.params }),
    };
  }
}

/* ----------------------------------- the api ------------------------------------ */

export type FromJsonOptions = { reuseExistingPanels?: boolean };

const EMPTY_RECT: Rect = { left: 0, top: 0, width: 0, height: 0 };

/**
 * Shares stay exact in the tree; what is painted is rounded to whole pixels,
 * each edge the same way, so neighbours share a boundary with no sub-pixel
 * seam and a widget's canvas is never asked for a fractional bitmap.
 */
export function drawnRect(rect: Rect): Rect {
  const left = Math.round(rect.left);
  const top = Math.round(rect.top);
  return { left, top, width: Math.round(rect.left + rect.width) - left, height: Math.round(rect.top + rect.height) - top };
}

function write(element: HTMLElement, rect: Rect): void {
  const drawn = drawnRect(rect);
  element.style.left = `${drawn.left}px`;
  element.style.top = `${drawn.top}px`;
  element.style.width = `${drawn.width}px`;
  element.style.height = `${drawn.height}px`;
}

/**
 * The workspace's layout, as the app has always addressed it. Dragon owns a
 * BSP tree of tiles; this is the surface the rest of the app calls,
 * reading and writing the layout JSON the app has always saved.
 */
export class DragonApi {
  #tree: Node | null = null;
  #order: string[] = [];
  readonly #panels = new Map<string, DragonPanel>();
  #active: string | null = null;
  #maximized: string | null = null;
  #host: HTMLElement | null = null;
  #metrics: Metrics = METRICS;
  #revision = 0;
  /**
   * The host's box as last measured, when it mounted or its ResizeObserver
   * reported: a gesture lays out against it on every move without reading
   * layout back from a DOM it has just written to.
   */
  #size: { width: number; height: number } = { width: 0, height: 0 };
  /** Each shown tile's rect as last written, in the host's coordinates. */
  readonly #drawn = new Map<string, Rect>();

  constructor(readonly host: DragonHost = NO_HOST) {}

  readonly #addPanelEvent = new Emitter<DragonPanel>();
  readonly #removePanelEvent = new Emitter<DragonPanel>();
  readonly #layoutFromJson = new Emitter<void>();
  readonly #layoutChange = new Emitter<void>();
  readonly #activePanelChange = new Emitter<DragonPanel | undefined>();
  readonly #maximizedChange = new Emitter<void>();
  /** Fired when React must draw a different set of tiles, or different props for them. */
  readonly #render = new Emitter<void>();

  readonly onDidAddPanel: Event<DragonPanel> = this.#addPanelEvent.event;
  readonly onDidRemovePanel: Event<DragonPanel> = this.#removePanelEvent.event;
  readonly onDidLayoutFromJSON: Event<void> = this.#layoutFromJson.event;
  readonly onDidLayoutChange: Event<void> = this.#layoutChange.event;
  readonly onDidActivePanelChange: Event<DragonPanel | undefined> = this.#activePanelChange.event;
  readonly onDidMaximizedGroupChange: Event<void> = this.#maximizedChange.event;
  readonly onDidRender: Event<void> = this.#render.event;

  /* ------------------------------- what it holds ------------------------------- */

  get panels(): DragonPanel[] {
    return this.#order.flatMap((id) => {
      const panel = this.#panels.get(id);
      return panel ? [panel] : [];
    });
  }

  get activePanel(): DragonPanel | undefined {
    return this.#active ? this.#panels.get(this.#active) : undefined;
  }

  /** Bumped whenever React must draw again; the host reads it as its store. */
  get revision(): number {
    return this.#revision;
  }

  get maximizedId(): string | null {
    return this.#maximized;
  }

  /** The layout tree itself; Dragon's own callers (the drag models, the commands) work on this. */
  get tree(): Node | null {
    return this.#tree;
  }

  get metrics(): Metrics {
    return this.#metrics;
  }

  get element(): HTMLElement | null {
    return this.#host;
  }

  /** The box the tiles are laid out in, in the host's own coordinates. */
  get container(): Rect {
    if (!this.#host) return EMPTY_RECT;
    return { left: 0, top: 0, ...this.#size };
  }

  /** The box the tiles are laid out in, in the page's coordinates. */
  get viewport(): Rect {
    const host = this.#host;
    if (!host) return EMPTY_RECT;
    const box = host.getBoundingClientRect();
    return { left: box.left, top: box.top, ...this.#size };
  }

  /** The rect the engine last laid a tile out at, in the host's coordinates; none for a hidden one. */
  drawnRect(id: string): Rect | undefined {
    return this.#drawn.get(id);
  }

  getPanel(id: string): DragonPanel | undefined {
    return this.#panels.get(id);
  }

  hasMaximizedGroup(): boolean {
    return this.#maximized !== null;
  }

  exitMaximizedGroup(): void {
    this.maximize(null);
  }

  /* --------------------------------- the host --------------------------------- */

  mount(host: HTMLElement, metrics: Metrics): () => void {
    this.#host = host;
    this.#metrics = metrics;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.apply());
    observer?.observe(host);
    this.apply();
    return () => {
      observer?.disconnect();
      if (this.#host === host) this.#host = null;
    };
  }

  setMetrics(metrics: Metrics): void {
    this.#metrics = metrics;
    this.apply();
  }

  /**
   * Registers a tile's element; the engine writes its rect, React never does.
   * A tile of a widget object since replaced under the same id is ignored.
   */
  attach(panel: DragonPanel, element: HTMLElement | null): void {
    if (this.#panels.get(panel.id) !== panel) return;
    panel.mounted = element;
    if (element) this.draw();
  }

  /* ------------------------------- the operations ------------------------------ */

  /** Measures the host again, then lays the tiles out: for a host whose box may have changed. */
  apply(): void {
    const host = this.#host;
    if (!host) return;
    this.#size = { width: host.clientWidth, height: host.clientHeight };
    this.draw();
  }

  /**
   * Lays the tiles out in the host's box as last measured: one tree walk and
   * one style write per tile, with no React render and no layout read, so a
   * drag or resize frame costs a handful of nodes.
   */
  draw(): void {
    const host = this.#host;
    if (!host) return;
    const container = this.container;
    const maximized = this.#maximized;
    const saved = this.#tree && !maximized ? layout(this.#tree, container, this.#metrics) : null;
    const shown = saved && this.#preview ? layout(this.#preview, container, this.#metrics) : saved;
    this.#drawn.clear();
    for (const panel of this.#panels.values()) {
      const element = panel.mounted;
      const rect = maximized ? (panel.id === maximized ? container : undefined) : (shown?.rects[panel.id] ?? saved?.rects[panel.id]);
      // Kept for a tile React has yet to mount too: a widget made under the pointer is dragged from it.
      if (rect) this.#drawn.set(panel.id, drawnRect(rect));
      if (!element) continue;
      if (!rect) {
        element.style.display = "none";
        continue;
      }
      element.style.display = "";
      write(element, rect);
    }
    this.#drawSashes(shown?.sashes ?? []);
  }

  #preview: Node | null = null;

  /**
   * Draws the tiles where `tree` has them, and leaves the layout, so also what an app saves, as it
   * is. A tile missing from `tree` keeps its place. Null or the next `setTree` ends the preview.
   * `draggedIds` are the widgets of the held tile, which keeps a tab bar of its own.
   */
  preview(tree: Node | null, draggedIds: readonly string[] = []): void {
    this.#preview = tree;
    this.#draggedIds = draggedIds;
    this.draw();
    if (this.host.hasTabs) this.notifyRender();
  }

  #draggedIds: readonly string[] = [];

  /** The widgets in the tab bar over `id`, as drawn. */
  tabsOf(id: string): readonly string[] {
    if (this.#preview && this.#draggedIds.includes(id)) return this.#draggedIds;
    return tabsOf(tileOf(this.#preview ?? this.#tree, id) ?? leaf(id));
  }

  #sashes: Sash[] = [];

  get sashes(): readonly Sash[] {
    return this.#sashes;
  }

  #drawSashes(sashes: readonly Sash[]): void {
    const host = this.#host;
    if (!host) return;
    this.#sashes = [...sashes];
    const existing = host.querySelectorAll<HTMLElement>(":scope > .dragon-sash");
    sashes.forEach((sash, index) => {
      const element = existing[index] ?? host.appendChild(document.createElement("div"));
      element.className = `dragon-sash dragon-sash-${sash.dir}`;
      element.dataset.sash = String(index);
      write(element, sash.rect);
    });
    for (let index = sashes.length; index < existing.length; index += 1) existing[index].remove();
  }

  /**
   * The layout tree replaced wholesale; the only way the tree ever changes.
   * A change of shares alone is geometry, not layout: it writes the rects and
   * tells nobody, so a sash dragged across a workspace of twelve widgets
   * costs twelve style writes a frame and no React render anywhere.
   */
  setTree(next: Node | null): void {
    const before = this.#tree;
    const wasPreviewing = this.#preview !== null;
    this.#preview = null;
    this.#tree = next && flatten(next);
    this.draw();
    const isSame = sameArrangement(before, this.#tree);
    // React draws the tab bars, so it hears of a change of tabs.
    if (this.host.hasTabs && (!isSame || wasPreviewing)) this.notifyRender();
    if (isSame) return;
    const frontId = this.#active && tileOf(this.#tree, this.#active)?.id;
    if (frontId) this.setActivePanel(frontId);
    this.#layoutChange.fire();
  }

  addPanel(options: AddPanelOptions): DragonPanel {
    const existing = this.#panels.get(options.id);
    if (existing) {
      existing.api.updateParameters(options.params ?? {});
      return existing;
    }
    const panel = new DragonPanel(options.id, options.component, this, options);
    this.#panels.set(panel.id, panel);
    this.#order.push(panel.id);
    this.setTree(this.#placed(options));
    if (!options.inactive || this.#active === null) this.setActivePanel(panel.id);
    this.#addPanelEvent.fire(panel);
    this.notifyRender();
    return panel;
  }

  /** The tree with the new widget where the options ask for it. */
  #placed({ id, position }: AddPanelOptions): Node {
    const tree = this.#tree;
    if (!tree) return leaf(id);
    const edge = edgeOfDirection(position?.direction);
    const reference = position?.referencePanel;
    const isTab = this.host.hasTabs && position?.direction === "within";
    if (!isTab && position?.direction && !reference) return insertAtRoot(tree, edge, id);
    // No reference: beside the active widget.
    const anchor = [reference, this.#active].find((widget) => widget && hasLeaf(tree, widget)) ?? leafIds(tree).at(-1)!;
    // Behind the tab in front: `addPanel` brings it forward by making it active.
    return isTab ? showTab(insertTab(tree, anchor, id, position.index), tileOf(tree, anchor)!.id) : insert(tree, anchor, edge, id);
  }

  removePanel(panel: DragonPanel | { id: string }): void {
    const removed = this.#panels.get(panel.id);
    if (!removed) return;
    this.#panels.delete(removed.id);
    this.#order = this.#order.filter((id) => id !== removed.id);
    if (this.#maximized === removed.id) this.maximize(null);
    const tabs = tabsOf(tileOf(this.#tree, removed.id) ?? leaf(removed.id));
    this.setTree(this.#tree ? remove(this.#tree, removed.id) : null);
    // The tab that takes its place, else the first tile.
    const next = this.#tree && (tilesOf(this.#tree).find(({ id }) => tabs.includes(id))?.id ?? leafIds(this.#tree)[0]);
    if (this.#active === removed.id) this.setActivePanel(next ?? null);
    this.#removePanelEvent.fire(removed);
    this.notifyRender();
  }

  /** Moves a widget beside another one or into its tile as a tab, or against an edge of the whole workspace. */
  movePanel(id: string, { referencePanel: target, position, index }: MoveToOptions): void {
    const tree = this.#tree;
    if (!tree || !this.#panels.has(id)) return;
    const without = remove(tree, id);
    const edge = edgeOfDirection(position);
    if (!without) return;
    if (!target || target === id || !hasLeaf(without, target)) this.setTree(insertAtRoot(without, edge, id));
    else if (this.host.hasTabs && position === "within") this.setTree(insertTab(without, target, id, index));
    else this.setTree(insert(without, target, edge, id));
  }

  /** Moves one sash by `deltaPx` along its split. */
  resize(sash: Pick<Sash, "path" | "index">, deltaPx: number): void {
    if (!this.#tree) return;
    this.setTree(resizeSash(this.#tree, sash, deltaPx, this.container, this.#metrics));
  }

  /** Makes a widget the active one, and brings its tab forward. */
  setActivePanel(id: string | null): void {
    if (this.#active === id) return;
    const before = this.#active ? this.#panels.get(this.#active) : undefined;
    this.#active = id;
    this.#revision += 1;
    const inFront = id && tileOf(this.#tree, id)?.id;
    if (inFront && inFront !== id) {
      // A maximized tile stays maximized as its tab changes.
      if (this.#maximized === inFront) this.maximize(id);
      this.setTree(showTab(this.#tree!, id));
    }
    before?.api.notifyActive(false);
    const panel = id ? this.#panels.get(id) : undefined;
    panel?.api.notifyActive(true);
    this.#activePanelChange.fire(panel);
  }

  maximize(id: string | null): void {
    if (this.#maximized === id) return;
    const before = this.#maximized;
    this.#maximized = id && this.#panels.has(id) ? id : null;
    if (before === this.#maximized) return;
    this.#revision += 1;
    this.draw();
    this.#maximizedChange.fire();
  }

  clear(): void {
    const panels = this.panels;
    this.#panels.clear();
    this.#order = [];
    this.#maximized = null;
    this.#active = null;
    this.setTree(null);
    for (const panel of panels) this.#removePanelEvent.fire(panel);
    this.notifyRender();
  }

  /* ------------------------------- the document ------------------------------- */

  toJSON(): SerializedLayout {
    const container = this.container;
    return {
      grid: writeGrid(this.#tree, container, this.#metrics.gap),
      panels: Object.fromEntries(this.panels.map((panel) => [panel.id, panel.toJSON()])),
      ...(this.#active && { activeGroup: this.#active }),
    };
  }

  /**
   * Puts the layout back as the document holds it. With `reuseExistingPanels`
   * the widgets already open keep their React trees and their state; without
   * it, as when another workspace is shown, they are rebuilt.
   */
  fromJSON(layout: SerializedLayout, options: FromJsonOptions = {}): void {
    const tree = readGrid(layout, this.host.hasTabs);
    const ids = tree ? widgetIds(tree) : [];
    const gone = this.panels.filter((panel) => !ids.includes(panel.id));
    for (const panel of gone) {
      this.#panels.delete(panel.id);
      this.#order = this.#order.filter((id) => id !== panel.id);
    }
    for (const id of ids) {
      const saved = layout.panels[id] ?? { id };
      const reused = options.reuseExistingPanels ? this.#panels.get(id) : undefined;
      if (reused) {
        const savedParams = saved.params ?? {};
        // The same params keep their object, so the memoized tile and its widget skip the render.
        if (JSON.stringify(savedParams) !== JSON.stringify(reused.params)) reused.params = { ...savedParams };
        reused.title = saved.title;
        continue;
      }
      const panel = new DragonPanel(id, saved.contentComponent ?? "data", this, {
        title: saved.title,
        params: saved.params,
        tabComponent: saved.tabComponent,
      });
      this.#panels.set(id, panel);
      if (!this.#order.includes(id)) this.#order.push(id);
    }
    this.#order = [...ids.filter((id) => this.#panels.has(id)), ...this.#order.filter((id) => !ids.includes(id))];
    this.#maximized = null;
    const saved = readActivePanel(layout);
    const active = saved && this.#panels.has(saved) ? saved : (ids[0] ?? null);
    this.#active = active;
    this.setTree(tree && active ? showTab(tree, active) : tree);
    for (const panel of gone) this.#removePanelEvent.fire(panel);
    this.notifyRender();
    this.#layoutFromJson.fire();
    this.#activePanelChange.fire(this.activePanel);
  }

  /* -------------------------------- the renders ------------------------------- */

  /** Asks React for a new pass: the set of tiles, their titles or their params changed. */
  notifyRender(): void {
    this.#revision += 1;
    this.#render.fire();
  }

  /**
   * A widget's params changed. The widget hears it on its own
   * `onDidParametersChange`; the workspace hears it as a layout change, so an
   * app that saves the layout on `onDidLayoutChange` saves the params too.
   */
  notifyParams(): void {
    this.#layoutChange.fire();
  }

  dispose(): void {
    this.#addPanelEvent.dispose();
    this.#removePanelEvent.dispose();
    this.#layoutFromJson.dispose();
    this.#layoutChange.dispose();
    this.#activePanelChange.dispose();
    this.#maximizedChange.dispose();
    this.#render.dispose();
  }
}
