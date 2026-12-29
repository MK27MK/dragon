import { GAP, setup, WIDTH } from "./testing";
import { leafIds } from "./tree";
import { describe, expect, it, vi } from "vitest";

const widths = (api: ReturnType<typeof setup>["api"]) =>
  Object.fromEntries(api.panels.map((panel) => [panel.id, Math.round(panel.element.getBoundingClientRect().width)]));

describe("the workspace api", () => {
  it("opens one tile per widget, in a row", () => {
    const { api } = setup();
    expect(leafIds(api.tree!)).toEqual(["a", "b", "c", "d"]);
    // 295.5 each: the painted edges round to whole pixels, so no two tiles share a sub-pixel seam.
    expect(Object.values(widths(api))).toEqual([296, 295, 296, 295]);
    expect(Object.values(widths(api)).reduce((sum, width) => sum + width, 0)).toBe(WIDTH - 3 * GAP);
    expect(api.sashes).toHaveLength(3);
  });

  it("writes every rect to the DOM itself, with no render in the way", () => {
    const { elementOf } = setup(["a", "b"]);
    expect(elementOf("a").style.left).toBe("0px");
    expect(elementOf("b").style.left).toBe("603px");
    expect(elementOf("b").style.width).toBe("597px");
  });

  it("knows where a new widget lies before React mounts its tile, so a drag can start from it", () => {
    const { api, elementOf } = setup(["a", "b"]);
    api.addPanel({ id: "c", component: "data", position: { referencePanel: "b", direction: "right" } });
    expect(api.getPanel("c")!.mounted).toBeNull();
    expect(api.drawnRect("c")).toMatchObject({ top: 0, height: 600 });
    expect(api.drawnRect("b")!.width).toBe(Number.parseFloat(elementOf("b").style.width));
  });

  it("splits the widget a new one is opened beside, leaving the rest where it was", () => {
    const { api } = setup(["a", "b"]);
    const before = widths(api);
    api.addPanel({ id: "c", component: "data", position: { referencePanel: "a", direction: "below" } });
    expect(leafIds(api.tree!)).toEqual(["a", "c", "b"]);
    expect(widths(api).b).toBe(before.b);
  });

  it("opens the first widget as the whole workspace", () => {
    const { api } = setup([]);
    api.addPanel({ id: "only", component: "data" });
    expect(api.tree).toEqual({ t: "leaf", id: "only" });
    expect(api.activePanel?.id).toBe("only");
  });

  it("gives a closed widget's space to its siblings and keeps the rest", () => {
    const { api } = setup(["a", "b", "c"]);
    api.getPanel("b")!.api.close();
    expect(leafIds(api.tree!)).toEqual(["a", "c"]);
    expect(widths(api)).toEqual({ a: 597, c: 597 });
  });

  it("empties the workspace with the last widget", () => {
    const { api } = setup(["a"]);
    api.removePanel(api.getPanel("a")!);
    expect(api.tree).toBeNull();
    expect(api.panels).toEqual([]);
    expect(api.activePanel).toBeUndefined();
  });

  it("merges params and tells only that widget", () => {
    const { api } = setup(["a", "b"]);
    const seen: Record<string, unknown>[] = [];
    api.getPanel("a")!.api.onDidParametersChange((params) => seen.push(params));
    const other = vi.fn();
    api.getPanel("b")!.api.onDidParametersChange(other);
    api.getPanel("a")!.api.updateParameters({ renderer: "table" });
    expect(seen).toEqual([{ style: "old", renderer: "table" }]);
    expect(other).not.toHaveBeenCalled();
  });

  it("clears a param given as undefined, as the params history needs", () => {
    const { api } = setup(["a"]);
    api.getPanel("a")!.api.updateParameters({ style: undefined });
    expect(api.toJSON().panels.a.params).toEqual({ style: undefined });
  });

  it("maximizes one tile over the others and lets it back out", () => {
    const { api, elementOf } = setup(["a", "b"]);
    const changed = vi.fn();
    api.onDidMaximizedGroupChange(changed);
    api.getPanel("a")!.api.maximize();
    expect(api.hasMaximizedGroup()).toBe(true);
    expect(api.getPanel("a")!.api.isMaximized()).toBe(true);
    expect(elementOf("a").style.width).toBe(`${WIDTH}px`);
    expect(elementOf("b").style.display).toBe("none");
    expect(api.getPanel("b")!.api.isVisible).toBe(false);
    api.exitMaximizedGroup();
    expect(api.hasMaximizedGroup()).toBe(false);
    expect(elementOf("b").style.display).toBe("");
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("follows the active widget", () => {
    const { api } = setup(["a", "b"]);
    const seen: (string | undefined)[] = [];
    api.onDidActivePanelChange((panel) => seen.push(panel?.id));
    api.getPanel("a")!.api.setActive();
    expect(api.activePanel?.id).toBe("a");
    expect(api.getPanel("a")!.api.isActive).toBe(true);
    expect(seen).toEqual(["a"]);
  });

  it("serves the layout document the storage reads", () => {
    const { api } = setup(["a", "b"]);
    const saved = api.toJSON();
    expect(saved.grid).toMatchObject({ width: 1200, height: 600, orientation: "HORIZONTAL" });
    expect(saved.grid.root.type).toBe("branch");
    expect(Object.keys(saved.panels)).toEqual(["a", "b"]);
    expect(saved.panels.a).toMatchObject({ id: "a", contentComponent: "data", params: { style: "old" } });
  });

  it("restores a layout exactly, with no pixel drift across the round trip", () => {
    const { api } = setup(["a", "b", "c"]);
    api.resize({ path: [], index: 0 }, 120);
    const saved = api.toJSON();
    const before = widths(api);
    api.resize({ path: [], index: 1 }, -200);
    expect(widths(api)).not.toEqual(before);
    api.fromJSON(saved, { reuseExistingPanels: true });
    expect(widths(api)).toEqual(before);
    // Twice more: the drift the old snapshot correction existed to undo cannot accumulate.
    api.fromJSON(api.toJSON(), { reuseExistingPanels: true });
    api.fromJSON(api.toJSON(), { reuseExistingPanels: true });
    expect(widths(api)).toEqual(before);
  });

  it("keeps the widgets mounted when a layout is restored onto them", () => {
    const { api } = setup(["a", "b"]);
    const panel = api.getPanel("a")!;
    api.fromJSON(api.toJSON(), { reuseExistingPanels: true });
    expect(api.getPanel("a")).toBe(panel);
  });

  it("keeps a restored widget's params object when its params did not change", () => {
    const { api } = setup(["a", "b"]);
    api.getPanel("a")!.api.updateParameters({ style: "old" });
    const params = api.getPanel("a")!.params;
    api.fromJSON(api.toJSON(), { reuseExistingPanels: true });
    expect(api.getPanel("a")!.params).toBe(params);
    const changed = api.toJSON();
    changed.panels.a = { ...changed.panels.a, params: { style: "new" } };
    api.fromJSON(changed, { reuseExistingPanels: true });
    expect(api.getPanel("a")!.params).toEqual({ style: "new" });
  });

  it("rebuilds the widgets when another workspace is shown", () => {
    const { api } = setup(["a", "b"]);
    const panel = api.getPanel("a")!;
    api.fromJSON(api.toJSON());
    expect(api.getPanel("a")).not.toBe(panel);
    expect(api.getPanel("a")!.mountKey).not.toBe(panel.mountKey);
  });

  it("tells the workspace when a layout was restored and what went away", () => {
    const { api } = setup(["a", "b"]);
    const restored = vi.fn();
    const removed: string[] = [];
    api.onDidLayoutFromJSON(restored);
    api.onDidRemovePanel((panel) => removed.push(panel.id));
    const saved = api.toJSON();
    api.fromJSON({ ...saved, grid: { ...saved.grid, root: { type: "branch", data: [{ type: "leaf", data: { id: "a", views: ["a"], activeView: "a" } }] } } });
    expect(removed).toEqual(["b"]);
    expect(restored).toHaveBeenCalledOnce();
    expect(api.panels.map(({ id }) => id)).toEqual(["a"]);
  });

  it("empties the workspace on clear", () => {
    const { api } = setup(["a", "b"]);
    api.clear();
    expect(api.panels).toEqual([]);
    expect(api.tree).toBeNull();
    expect(api.toJSON().panels).toEqual({});
  });

  it("moves a widget against an edge of the whole workspace", () => {
    const { api } = setup(["a", "b", "c"]);
    api.getPanel("a")!.api.moveTo({ position: "below" });
    expect(api.tree).toMatchObject({ t: "split", dir: "col" });
    expect(leafIds(api.tree!)).toEqual(["b", "c", "a"]);
  });

  it("moves a widget beside another one", () => {
    const { api } = setup(["a", "b", "c"]);
    api.getPanel("a")!.api.moveTo({ referencePanel: "c", position: "right" });
    expect(leafIds(api.tree!)).toEqual(["b", "c", "a"]);
  });


  it("draws one sash between each pair of tiles and takes them away with the tiles", () => {
    const { api, root } = setup(["a", "b", "c"]);
    expect(root.querySelectorAll(".dragon-sash")).toHaveLength(2);
    api.getPanel("c")!.api.close();
    expect(root.querySelectorAll(".dragon-sash")).toHaveLength(1);
  });

  it("lays out again when the window changes, losing nothing", () => {
    const { api, root } = setup(["a", "b"]);
    api.resize({ path: [], index: 0 }, 150);
    const shares = (api.tree as { sizes: readonly number[] }).sizes;
    root.clientWidth = 2400;
    api.apply();
    expect((api.tree as { sizes: readonly number[] }).sizes).toEqual(shares);
    expect(Math.round(api.getPanel("a")!.element.getBoundingClientRect().width)).toBe(1498);
  });
});
