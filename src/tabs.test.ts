import { describe, expect, it, vi } from "vitest";
import type { DragonHost } from "./api";
import { restoreLayout } from "./motion";
import { moved } from "./navigate";
import { expectClean, FakeElement, setup as setupStandard, steps } from "./testing";
import { insert, insertTab, leaf, leafIds, remove, reorder, showTab, split, stack, swap, tabsOf, tilesOf, widgetIds } from "./tree";

const HEADER_HEIGHT = 30;
const BAR_Y = 15;

/** A row of four tiles, 295.5px wide each, in a workspace with tabs. */
function setup(host: Partial<DragonHost> = {}) {
  const workspace = setupStandard(["a", "b", "c", "d"], { hasTabs: true, ...host });
  for (const { id } of workspace.api.panels) {
    workspace.elementOf(id).append(Object.assign(new FakeElement(), { className: "dragon-header", offsetHeight: HEADER_HEIGHT }));
  }
  const tabs = () => tilesOf(workspace.api.tree!).map((tile) => tabsOf(tile).map((id) => (id === tile.id ? id.toUpperCase() : id)).join(""));
  const isHidden = (id: string) => workspace.elementOf(id).style.display === "none";
  return { ...workspace, tabs, isHidden };
}

/** The same row with `b` and `c` as one tile, which shows `c`. */
function setupStack(host: Partial<DragonHost> = {}) {
  const workspace = setup(host);
  workspace.api.movePanel("c", { referencePanel: "b", position: "within" });
  workspace.api.setTree(split("row", tilesOf(workspace.api.tree!)));
  steps.length = 0;
  return workspace;
}

const escape = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));

describe("tabs in the tree", () => {
  const tree = split("row", [leaf("a"), stack(["b", "c", "d"], "c")]);

  it("adds a tab at a place, in front", () => {
    expect(insertTab(tree, "d", "e", 1)).toEqual(split("row", [leaf("a"), stack(["b", "e", "c", "d"], "e")]));
    expect(insertTab(tree, "a", "e")).toEqual(split("row", [stack(["a", "e"], "e"), stack(["b", "c", "d"], "c")]));
  });

  it("shows the next tab when the one in front goes, or the last", () => {
    expect(remove(tree, "c")).toEqual(split("row", [leaf("a"), stack(["b", "d"], "d")]));
    expect(remove(showTab(tree, "d"), "d")).toEqual(split("row", [leaf("a"), stack(["b", "c"], "c")]));
    expect(remove(tree, "b")).toEqual(split("row", [leaf("a"), stack(["c", "d"], "c")]));
  });

  it("removes, inserts, swaps and reorders a tile with its tabs", () => {
    const tile = stack(["b", "c", "d"], "c");
    expect(remove(tree, tile)).toEqual(leaf("a"));
    expect(insert(leaf("a"), "a", "left", tile)).toEqual(split("row", [tile, leaf("a")]));
    expect(swap(tree, "a", "b")).toEqual(split("row", [tile, leaf("a")]));
    expect(reorder(tree, "a", "d", "right")).toEqual(split("row", [tile, leaf("a")]));
  });

  it("finds a tile by a widget behind another tab", () => {
    expect(insert(tree, "b", "right", "e")).toEqual(split("row", [leaf("a"), stack(["b", "c", "d"], "c"), leaf("e")], [0.5, 0.25, 0.25]));
  });
});

describe("tabs from code", () => {
  it("opens a widget as a tab, in front unless it is inactive", () => {
    const { api, tabs } = setup();
    api.addPanel({ id: "e", component: "data", position: { referencePanel: "b", direction: "within" } });
    api.addPanel({ id: "f", component: "data", position: { referencePanel: "b", direction: "within", index: 0 }, inactive: true });
    expect(tabs()).toEqual(["A", "fbE", "C", "D"]);
    expect(api.activePanel!.id).toBe("e");
  });

  it("shows one widget of a tile, and brings another forward when it becomes active", () => {
    const { api, isHidden, elementOf } = setupStack();
    expect([isHidden("b"), isHidden("c")]).toEqual([true, false]);
    expect(api.getPanel("b")!.api.isVisible).toBe(false);
    const box = elementOf("c").getBoundingClientRect();
    api.setActivePanel("b");
    expect([isHidden("b"), isHidden("c")]).toEqual([false, true]);
    expect(elementOf("b").getBoundingClientRect()).toEqual(box);
  });

  it("makes the tab that takes the place of a closed one active", () => {
    const { api, tabs } = setupStack();
    api.setActivePanel("c");
    api.removePanel({ id: "c" });
    expect(tabs()).toEqual(["A", "B", "D"]);
    expect(api.activePanel!.id).toBe("b");
  });

  it("keeps a tile maximized as its tab changes", () => {
    const { api, isHidden } = setupStack();
    api.maximize("c");
    api.setActivePanel("b");
    expect(api.maximizedId).toBe("b");
    expect([isHidden("a"), isHidden("b"), isHidden("c")]).toEqual([true, false, true]);
  });

  it("moves a tile with its tabs one step", () => {
    const { api } = setupStack();
    expect(leafIds(moved(api, "b", "left")!)).toEqual(["c", "a", "d"]);
    expect(widgetIds(moved(api, "b", "left")!)).toEqual(["b", "c", "a", "d"]);
  });
});

describe("saved tabs", () => {
  it("come back in their order, with the same one in front", () => {
    const { api, tabs } = setupStack();
    api.setActivePanel("a");
    const saved = api.toJSON();
    api.clear();
    api.fromJSON(JSON.parse(JSON.stringify(saved)));
    expect(tabs()).toEqual(["A", "bC", "D"]);
    expect(api.toJSON()).toEqual(saved);
  });

  it("open as tiles of their own in a workspace without tabs", () => {
    const saved = setupStack().api.toJSON();
    const { api } = setupStandard();
    api.fromJSON(saved);
    expect(leafIds(api.tree!)).toEqual(["a", "c", "b", "d"]);
    expect(widgetIds(api.tree!)).toHaveLength(4);
  });
});

describe("a workspace without tabs", () => {
  it("makes none, whatever a drop or a call asks for", () => {
    const { api, begin, move, drop } = setupStandard();
    api.addPanel({ id: "e", component: "data", position: { referencePanel: "a", direction: "within" } });
    api.movePanel("b", { referencePanel: "a", position: "within" });
    begin("d");
    move(100, 300);
    drop(100, 300);
    expect(tilesOf(api.tree!)).toHaveLength(5);
  });
});

describe.each(["standard", "live-reflow"] as const)("tab drags in %s mode", (mode) => {
  const host = { dragMode: () => mode };
  const slotOf = (root: FakeElement) => root.querySelector(".dragon-slot-detached");

  it("makes a tab of a tile dropped on the middle of another, as one undo step", () => {
    const { api, root, begin, move, drop, tabs, elementOf } = setup(host);
    const saved = api.toJSON();
    const start = { x: 1000, y: BAR_Y };
    begin("d", { at: start });
    // The middle of a: 196 of 396px in standard mode, 148 of 296px in live reflow, which aims with the hand.
    const [x, y] = mode === "standard" ? [198, 300] : [60, 200];
    move(x, y);
    const slotRect = slotOf(root)!.getBoundingClientRect();
    expect(api.toJSON()).toEqual(saved);
    drop(x, y);
    expect(tabs()).toEqual(["aD", "B", "C"]);
    expect(slotRect.top).toBe(0);
    expect(elementOf("d").getBoundingClientRect().height).toBe(600);
    expect(api.activePanel!.id).toBe("d");
    expect(steps).toHaveLength(1);
    restoreLayout(api, steps[0]);
    expect(tabs()).toEqual(["A", "B", "C", "D"]);
    expectClean(root);
  });

  it("puts a tab where it is dropped in a tab bar, and shows the place", () => {
    const { root, begin, move, drop, tabs } = setup(host);
    begin("d", { at: { x: 1000, y: 300 } });
    move(20, BAR_Y);
    expect(slotOf(root)!.getBoundingClientRect()).toMatchObject({ left: 0, top: 0, height: HEADER_HEIGHT });
    drop(20, BAR_Y);
    expect(tabs()).toEqual(["Da", "B", "C"]);
  });

  it("shows the new tab in the bar before the release, and takes it out as the aim leaves", () => {
    const { api, root, begin, move } = setup(host);
    begin("d", { at: { x: 1000, y: 300 } });
    move(20, BAR_Y);
    expect(api.tabsOf("a")).toEqual(["d", "a"]);
    expect(api.tabsOf("d")).toEqual(["d"]);
    move(600, 700);
    expect(api.tabsOf("a")).toEqual(["a"]);
    move(20, BAR_Y);
    escape();
    expect(api.tabsOf("a")).toEqual(["a"]);
    expectClean(root);
  });

  it("reorders the tabs of a tile", () => {
    const { begin, move, drop, tabs, elementOf } = setupStack(host);
    const { left } = elementOf("c").getBoundingClientRect();
    begin("c", { at: { x: left + 200, y: BAR_Y } });
    move(left + 20, BAR_Y);
    drop(left + 20, BAR_Y);
    expect(tabs()).toEqual(["A", "Cb", "D"]);
    expect(steps).toHaveLength(1);
  });

  it("takes a tab out of its tile, which shows the other at once", () => {
    const { begin, move, drop, tabs, isHidden, elementOf } = setupStack(host);
    const box = elementOf("c").getBoundingClientRect();
    begin("c", { at: { x: box.left + 200, y: BAR_Y } });
    move(box.left + 200, 200);
    expect(isHidden("b")).toBe(false);
    // Past the bottom of the workspace: its whole bottom edge.
    move(600, 700);
    drop(600, 700);
    expect(tabs()).toEqual(["A", "B", "D", "C"]);
    expect(steps).toHaveLength(1);
  });

  it("drags a tab that is behind another", () => {
    const { begin, move, drop, tabs, elementOf } = setupStack(host);
    const { left } = elementOf("c").getBoundingClientRect();
    begin("b", { at: { x: left + 20, y: BAR_Y } });
    move(600, 700);
    drop(600, 700);
    expect(tabs()).toEqual(["A", "C", "D", "B"]);
  });

  it("moves every tab with a whole tile", () => {
    const { begin, move, drop, tabs, elementOf } = setupStack(host);
    const { left, width } = elementOf("c").getBoundingClientRect();
    begin("c", { at: { x: left + width - 20, y: BAR_Y }, isWholeTile: true });
    move(20, BAR_Y);
    drop(20, BAR_Y);
    expect(tabs()).toEqual(["bCa", "D"]);
  });

  it("puts the tabs back on Escape, with no undo step", () => {
    const { api, root, begin, move, isHidden } = setupStack(host);
    api.setActivePanel("c");
    const saved = api.toJSON();
    const onRender = vi.fn();
    begin("c", { at: { x: 500, y: BAR_Y } });
    move(20, BAR_Y);
    api.onDidRender(onRender);
    escape();
    expect(api.toJSON()).toEqual(saved);
    expect(api.tabsOf("c")).toEqual(["b", "c"]);
    expect([isHidden("b"), isHidden("c")]).toEqual([true, false]);
    expect(onRender).toHaveBeenCalled();
    expect(steps).toHaveLength(0);
    expectClean(root);
  });

  it("puts a tab back on a release near its start", () => {
    const { api, begin, move, drop, isHidden } = setupStack(host);
    begin("c", { at: { x: 500, y: BAR_Y } });
    move(510, BAR_Y);
    drop(510, BAR_Y);
    expect(api.tabsOf("c")).toEqual(["b", "c"]);
    expect([isHidden("b"), isHidden("c")]).toEqual([true, false]);
    expect(steps).toHaveLength(0);
  });
});
