import { afterEach, beforeEach, expect, vi } from "vitest";
import { DragonApi, NO_HOST, type DragonHost } from "./api";
import { leaf, split } from "./tree";
import { DWELL_MS, startTileDrag, type TileDragOptions } from "./drag";
import type { Rect } from "./drop-target";
import type { SerializedLayout } from "./serialize";

/**
 * For Vitest tests of Dragon and of the hosts apps supply to Dragon: a workspace of four
 * tiles in a row, over a fake DOM. The engine is the real one, so a test needs
 * no stand-in for it, only elements to write rects into. Importing this file
 * registers its `beforeEach` and `afterEach`.
 */
const px = (value: string) => (value.endsWith("px") ? Number.parseFloat(value) : 0);

const className = (selector: string) => selector.replace(":scope > ", "").replace(/^\./, "");

export class FakeElement extends EventTarget {
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  className = "";
  dataset: Record<string, string> = {};
  tabIndex = -1;
  clientWidth = 0;
  clientHeight = 0;
  style = {
    left: "",
    top: "",
    width: "",
    height: "",
    display: "",
    transform: "",
    background: "",
    zIndex: "",
    position: "",
    removeProperty(key: string) {
      (this as unknown as Record<string, string>)[key] = "";
    },
  };
  classList = {
    add: (...keys: string[]) => {
      this.className = [...new Set([...this.className.split(" ").filter(Boolean), ...keys])].join(" ");
    },
    remove: (...keys: string[]) => {
      this.className = this.className.split(" ").filter((key) => key && !keys.includes(key)).join(" ");
    },
    contains: (key: string) => this.className.split(" ").includes(key),
  };
  /** Set for the host; a tile's box is whatever the engine wrote into its style. */
  box: Rect | null = null;

  append(...nodes: FakeElement[]) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  appendChild(node: FakeElement) {
    this.append(node);
    return node;
  }

  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((node) => node !== this);
  }

  closest(selector: string): FakeElement | null {
    return this.classList.contains(className(selector)) ? this : (this.parentElement?.closest(selector) ?? null);
  }

  querySelectorAll(selector: string): FakeElement[] {
    const key = className(selector);
    return this.children.flatMap((node) => [...(node.classList.contains(key) ? [node] : []), ...node.querySelectorAll(selector)]);
  }

  querySelector(selector: string): FakeElement | null {
    const key = className(selector);
    return this.children.find((node) => node.classList.contains(key)) ?? null;
  }

  getBoundingClientRect(): Rect {
    if (this.box) return this.box;
    return { left: px(this.style.left), top: px(this.style.top), width: px(this.style.width), height: px(this.style.height) };
  }

  getAnimations() {
    return [];
  }

  animate = vi.fn(() => ({ addEventListener: vi.fn(), finished: Promise.resolve(), cancel: vi.fn(), id: "" }));
}

class FakePointer extends Event {
  button: number;
  buttons: number;
  clientX: number;
  clientY: number;
  pointerId = 1;
  altKey = false;
  constructor(type: string, init: MouseEventInit = {}) {
    super(type, init);
    this.button = init.button ?? 0;
    this.buttons = init.buttons ?? 0;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
  }
}

class FakeKey extends Event {
  key: string;
  constructor(type: string, init: KeyboardEventInit = {}) {
    super(type, init);
    this.key = init.key ?? "";
  }
}

export const pointer = (type: string, x: number, y: number, buttons = 1) =>
  new MouseEvent(type, { button: 0, buttons, clientX: x, clientY: y, cancelable: true }) as PointerEvent;

export const key = (name: string) => new KeyboardEvent("keydown", { key: name, cancelable: true });

let time: number;
let frames: Map<number, FrameRequestCallback>;
let frameId: number;

export const flush = (elapsed = 100) => {
  time += elapsed;
  const pending = [...frames.values()];
  frames.clear();
  for (const render of pending) render(time);
};

/** The undo steps the test's gestures recorded, unless `setup` was given a `recordStep` of its own. */
export const steps: SerializedLayout[] = [];

beforeEach(() => {
  steps.length = 0;
  time = 0;
  frames = new Map();
  frameId = 0;
  const body = new FakeElement();
  const windowTarget = new EventTarget();
  vi.stubGlobal("window", Object.assign(windowTarget, { matchMedia: () => ({ matches: false }) }));
  vi.stubGlobal("document", { body, createElement: () => new FakeElement() });
  vi.stubGlobal("MouseEvent", FakePointer);
  vi.stubGlobal("KeyboardEvent", FakeKey);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal("requestAnimationFrame", (render: FrameRequestCallback) => {
    frames.set(++frameId, render);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.spyOn(performance, "now").mockImplementation(() => time);
});

afterEach(() => {
  window.dispatchEvent(new Event("pointercancel"));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

export const WIDTH = 1200;
export const HEIGHT = 600;
export const GAP = 6;

export function setup(ids: readonly string[] = ["a", "b", "c", "d"], host: Partial<DragonHost> = {}) {
  const api = new DragonApi({ ...NO_HOST, recordStep: (before) => steps.push(before), ...host });
  const root = new FakeElement();
  root.className = "dragon";
  root.box = { left: 0, top: 0, width: WIDTH, height: HEIGHT };
  root.clientWidth = WIDTH;
  root.clientHeight = HEIGHT;
  (document.body as unknown as FakeElement).append(root);
  api.mount(root as unknown as HTMLElement, { gap: GAP, min: 90 });
  ids.forEach((id, index) => {
    api.addPanel({
      id,
      component: "data",
      params: { style: "old" },
      ...(index > 0 && { position: { referencePanel: ids[index - 1], direction: "right" as const } }),
    });
    const element = new FakeElement();
    element.className = "dragon-tile";
    root.append(element);
    api.attach(api.getPanel(id)!, element as unknown as HTMLElement);
  });
  // An even row, as a workspace of equal widgets is: insert halves the tile it splits.
  if (ids.length > 1) api.setTree(split("row", ids.map(leaf)));

  const elementOf = (id: string) => api.getPanel(id)!.element as unknown as FakeElement;

  /** Grabs a tile at its centre, or at `at` (its header, as a hand does). */
  const begin = (id = "d", { at, ...options }: TileDragOptions & { at?: { x: number; y: number } } = {}) => {
    const panel = api.getPanel(id)!;
    const rect = panel.element.getBoundingClientRect();
    const grab = at ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    return startTileDrag(api, panel.api, pointer("pointerdown", grab.x, grab.y), options);
  };

  /** Moves the pointer and holds it there for a frame and one dwell (DWELL_MS), long enough for the layout to answer. */
  const move = (x: number, y: number) => {
    window.dispatchEvent(pointer("pointermove", x, y));
    flush();
    flush(DWELL_MS);
  };

  const drop = (x: number, y: number) => window.dispatchEvent(pointer("pointerup", x, y, 0));

  const changeParams = (id: string, params: Record<string, unknown>) => api.getPanel(id)?.api.updateParameters(params);

  return { api, root, begin, move, drop, elementOf, changeParams };
}

export const expectClean = (root: FakeElement) => {
  expect(root.querySelectorAll(".tile-lifted")).toHaveLength(0);
  expect(root.querySelectorAll(".dragon-split-guide")).toHaveLength(0);
  expect((document.body as unknown as FakeElement).classList.contains("tile-drag-active")).toBe(false);
  expect(frames.size).toBe(0);
};
