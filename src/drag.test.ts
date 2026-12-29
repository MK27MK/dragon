import { DWELL_MS, HOLD_MARGIN, aim, startCornerDrag, startTileDrag, type Corner } from "./drag";
import { equalizeLayout, startSashDrag } from "./sash-drag";
import { expectClean, flush, pointer, setup as setupStandard, steps } from "./testing";
import { leaf, leafIds, layout, split, type Node } from "./tree";
import type { DragonHost } from "./api";
import type { Point } from "./drop-target";
import { describe, expect, it, vi } from "vitest";

/** A workspace in live reflow mode. `setupStandard` leaves the mode to Dragon's default. */
const setup = (ids?: readonly string[], host: Partial<DragonHost> = {}) => setupStandard(ids, { dragMode: () => "live-reflow", ...host });

const BOX = { left: 0, top: 0, width: 1200, height: 600 };
const METRICS = { gap: 6, min: 90 };

const widths = (tree: Node) =>
  Object.fromEntries(Object.entries(layout(tree, BOX, METRICS).rects).map(([id, rect]) => [id, Math.round(rect.width)]));

const grab = (api: ReturnType<typeof setup>["api"], id: string) => {
  const rect = api.getPanel(id)!.element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
};

describe("what a drag aims at", () => {
  it("drops against the nearest edge of the tile under the pointer", () => {
    const { api } = setup();
    const start = grab(api, "d");
    // Over a's left half: the left edge of a.
    const candidate = aim(api, "d", start, { x: 60, y: 300 }, api.getPanel("d")!.element.getBoundingClientRect());
    expect(leafIds(candidate!.tree)).toEqual(["d", "a", "b", "c"]);
    expect(candidate!.placement).toEqual({ tileId: "a", edge: "left" });
  });

  it("has no special meaning for the centre of a tile", () => {
    const { api } = setup();
    const start = grab(api, "d");
    const candidate = aim(api, "d", start, { x: 250, y: 300 }, api.getPanel("d")!.element.getBoundingClientRect());
    // No swap: past a's middle d goes beside it, and the row shifts along.
    expect(leafIds(candidate!.tree)).toEqual(["a", "d", "b", "c"]);
  });

  it("holds a tile's place in its row until the aim passes the neighbour's middle", () => {
    const { api } = setup();
    const start = grab(api, "d");
    const rect = api.getPanel("d")!.element.getBoundingClientRect();
    // Over its own slot, then over c's half next to it: d stays where it is.
    expect(aim(api, "d", start, { x: 1000, y: 300 }, rect)).toBeNull();
    expect(aim(api, "d", start, { x: 800, y: 300 }, rect)).toBeNull();
    expect(aim(api, "d", start, { x: 700, y: 300 }, rect)!.placement).toEqual({ tileId: "c", edge: "left" });
  });

  it("puts the tile against the whole workspace from its edge band", () => {
    const { api } = setup();
    const start = grab(api, "d");
    const candidate = aim(api, "d", start, { x: 600, y: 4 }, api.getPanel("d")!.element.getBoundingClientRect());
    expect(candidate!.placement).toEqual({ tileId: null, edge: "top" });
    expect(candidate!.tree).toMatchObject({ t: "split", dir: "col" });
  });

  it("reorders siblings without touching anyone's share", () => {
    const { api } = setup();
    const before = widths(api.tree!);
    const start = grab(api, "d");
    const candidate = aim(api, "d", start, { x: 60, y: 300 }, api.getPanel("d")!.element.getBoundingClientRect());
    expect(leafIds(candidate!.tree)).toEqual(["d", "a", "b", "c"]);
    expect(widths(candidate!.tree)).toEqual(before);
  });

  it("keeps the shares of the tiles the moved one only passes in a column", () => {
    // NQ on top, then orb_breakout, then a short Positions: lifting Positions
    // over orb_breakout swaps the two and leaves NQ exactly as tall as it was.
    const { api } = setup(["nq", "orb", "positions"]);
    api.setTree(split("col", [leaf("nq"), leaf("orb"), leaf("positions")], [0.5, 0.3, 0.2]));
    const heights = (tree: Node) => Object.fromEntries(Object.entries(layout(tree, BOX, METRICS).rects).map(([id, rect]) => [id, rect.height]));
    const before = heights(api.tree!);
    const rect = api.getPanel("positions")!.element.getBoundingClientRect();
    const start = { x: rect.left + rect.width / 2, y: rect.top + 12 };
    // The aim, which hangs below the header, passes orb_breakout's middle.
    const candidate = aim(api, "positions", start, { x: start.x, y: start.y - 160 }, rect);
    expect(leafIds(candidate!.tree)).toEqual(["nq", "positions", "orb"]);
    expect(heights(candidate!.tree)).toEqual(before);
  });
});

describe("the live reflow", () => {
  it("draws the held tile's slot where the tree gives it room, and takes it away on the drop", () => {
    const { api, begin, move, drop } = setup(undefined, { showsDropPreview: () => true });
    begin("d");
    move(60, 300);
    const tile = api.getPanel("d")!.element;
    const slot = tile.parentElement!.querySelector(".dragon-slot") as HTMLElement | null;
    expect(slot).not.toBeNull();
    expect([slot!.style.left, slot!.style.top]).toEqual([tile.style.left, tile.style.top]);
    drop(60, 300);
    expect(tile.parentElement!.querySelector(".dragon-slot")).toBeNull();
  });

  it("draws no slot while the drop preview is off, and reflows and drops all the same", () => {
    const { api, begin, move, drop } = setup();
    begin("d");
    move(60, 300);
    const tile = api.getPanel("d")!.element;
    expect(tile.parentElement!.querySelector(".dragon-slot")).toBeNull();
    expect(leafIds(api.tree!)).toEqual(["d", "a", "b", "c"]);
    drop(60, 300);
    expect(leafIds(api.tree!)).toEqual(["d", "a", "b", "c"]);
  });

  it("commits while the drag is in flight and records one step", () => {
    const { api, begin, move, drop } = setup();
    expect(begin("d")).toBe(true);
    move(60, 300);
    expect(leafIds(api.tree!)).toEqual(["d", "a", "b", "c"]);
    drop(60, 300);
    expect(steps).toHaveLength(1);
  });

  it("reads the host's place when the drag starts, never on a frame", () => {
    const { root, begin, move, drop } = setup();
    begin("d");
    move(60, 300);
    // A frame's layout read comes after the charts' frame callbacks resized their canvases: a forced layout.
    const hostReads = vi.spyOn(root, "getBoundingClientRect");
    for (let frame = 0; frame < 10; frame++) flush(16);
    expect(hostReads).not.toHaveBeenCalled();
    drop(60, 300);
  });

  it("commits nothing while the aim does not change the tree", () => {
    const { api, begin, move } = setup();
    begin("d");
    move(60, 300);
    const once = api.toJSON().grid;
    move(62, 300);
    move(58, 302);
    expect(api.toJSON().grid).toEqual(once);
  });

  it("keeps every share, however far the drag has wandered", () => {
    const { api, begin, move, drop } = setup();
    const before = widths(api.tree!);
    begin("d");
    move(60, 300);
    move(300, 300);
    move(900, 300);
    move(60, 300);
    drop(60, 300);
    // Exactly the drop made in one move: a reorder reshares nothing.
    expect(leafIds(api.tree!)).toEqual(["d", "a", "b", "c"]);
    expect(widths(api.tree!)).toEqual(before);
  });

  it("puts every share back when the drag wanders and comes home", () => {
    const { api, begin, move, drop } = setup();
    const before = api.toJSON();
    begin("d");
    move(60, 300);
    move(300, 300);
    move(1100, 300);
    drop(1100, 300);
    expect(api.toJSON().grid).toEqual(before.grid);
    expect(steps).toHaveLength(0);
  });

  it("puts the tree back exactly on Escape, leaving no history step", () => {
    const { api, begin, move } = setup();
    const before = api.toJSON();
    begin("d");
    move(60, 300);
    expect(api.toJSON().grid).not.toEqual(before.grid);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(api.toJSON().grid).toEqual(before.grid);
    expect(steps).toHaveLength(0);
  });

  it("holds a tile beside a group of widgets in its place until it leaves its own slot", () => {
    // A 2×2 block on the left, d alone and full height on the right: d's
    // neighbour is the block, so no sibling reorder applies and the vacated
    // slot is the block's to grow into.
    const { api, begin, move } = setup(["a", "b", "c", "e", "d"]);
    api.setTree(split("row", [split("col", [split("row", [leaf("a"), leaf("b")]), split("row", [leaf("c"), leaf("e")])]), leaf("d")]));
    const before = api.toJSON().grid;
    const header = { x: 900, y: 12 };
    begin("d", { at: header });
    for (const [dx, dy] of [[-10, 4], [-25, 12], [-60, 30], [-120, 60], [20, 40]]) {
      move(header.x + dx, header.y + dy);
      expect(api.toJSON().grid).toEqual(before);
    }
    // Out of its own slot, over the block: the move happens.
    move(300, 300);
    expect(api.toJSON().grid).not.toEqual(before);
  });

  it("moves the first tile past the second without disturbing the third", () => {
    // The row sits on top of nq, beside a full-height positions.
    const { api, begin, move } = setup(["es", "orb", "cell", "nq", "positions"]);
    const top = split("row", [leaf("es"), leaf("orb"), leaf("cell")], [0.25, 0.25, 0.5]);
    api.setTree(split("row", [split("col", [top, leaf("nq")], [0.68, 0.32]), leaf("positions")], [0.7, 0.3]));
    const es = api.getPanel("es")!.element.getBoundingClientRect();
    const header = { x: es.left + 30, y: es.top + 12 };
    begin("es", { at: header });
    const orders = new Set<string>();
    for (let dx = 10; dx <= 300; dx += 10) {
      move(header.x + dx, header.y);
      orders.add(leafIds(api.tree!).join(","));
    }
    expect([...orders]).toEqual(["es,orb,cell,nq,positions", "orb,es,cell,nq,positions"]);
  });

  it("aims a tall tile where it is held, not at its centre halfway down", () => {
    // es, nq and cell stacked on the left; orb and positions full height.
    // Held by its header and dragged left along the top, orb lands beside es.
    const { api, begin, move } = setup(["es", "nq", "cell", "orb", "positions"]);
    api.setTree(split("row", [split("col", [leaf("es"), leaf("nq"), leaf("cell")]), leaf("orb"), leaf("positions")], [0.5, 0.25, 0.25]));
    const orb = api.getPanel("orb")!.element.getBoundingClientRect();
    begin("orb", { at: { x: orb.left + 40, y: orb.top + 12 } });
    const besideEs = (first: string, second: string) => ({
      dir: "row",
      kids: [{ dir: "col", kids: [{ dir: "row", kids: [{ id: first }, { id: second }] }, { id: "nq" }, { id: "cell" }] }, { id: "positions" }],
    });
    // Its hand hangs 108 px right of the pointer and 120 px below it: in es's right band.
    move(420, 40);
    expect(api.tree).toMatchObject(besideEs("es", "orb"));
  });

  it("stands the tile beside the whole column from the outermost strip of a tile's edge", () => {
    const { api } = setup(["es", "nq", "orb", "positions"]);
    api.setTree(split("row", [split("col", [leaf("es"), leaf("nq")]), leaf("orb"), leaf("positions")], [0.5, 0.25, 0.25]));
    const rect = api.getPanel("positions")!.element.getBoundingClientRect();
    const start = { x: rect.left + 40, y: rect.top + 12 };
    // The hand hangs 108 px right of the pointer and 120 px below it.
    const aimAt = (x: number) => aim(api, "positions", start, { x: x - 108, y: 80 }, rect)!.tree;
    const es = api.getPanel("es")!.element.getBoundingClientRect();
    expect(aimAt(es.left + es.width - 10)).toMatchObject({
      dir: "row",
      kids: [{ dir: "col", kids: [{ id: "es" }, { id: "nq" }] }, { id: "positions" }, { id: "orb" }],
    });
    expect(aimAt(es.left + es.width - 60)).toMatchObject({
      dir: "row",
      kids: [{ dir: "col", kids: [{ dir: "row", kids: [{ id: "es" }, { id: "positions" }] }, { id: "nq" }] }, { id: "orb" }],
    });
  });

  it("records nothing when the tile is dropped where it already was", () => {
    const { api, begin, move, drop } = setup();
    begin("d");
    move(1100, 300);
    drop(1100, 300);
    expect(steps).toHaveLength(0);
  });
});

describe("default standard mode", () => {
  const slotOf = (root: ReturnType<typeof setup>["root"]) => root.querySelector(".dragon-slot-detached");

  it("fills the space the held tile leaves, and changes no saved layout before the release", () => {
    const { api, begin, move, drop, elementOf } = setupStandard();
    const before = api.toJSON();
    const onChange = vi.fn();
    api.onDidLayoutChange(onChange);
    begin("d");
    move(150, 300);
    // Three tiles share the row d left: (1200 - 2 gaps) / 3.
    expect(["a", "b", "c"].map((id) => elementOf(id).getBoundingClientRect().width)).toEqual([396, 396, 396]);
    expect(api.toJSON()).toEqual(before);
    expect(onChange).not.toHaveBeenCalled();
    drop(150, 300);
    expect(leafIds(api.tree!)).toEqual(["d", "a", "b", "c"]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(steps).toHaveLength(1);
  });

  it("shows the slot exactly where the release puts the tile", () => {
    const { root, begin, move, drop, elementOf } = setupStandard();
    begin("d");
    move(60, 500);
    const shown = slotOf(root)!.getBoundingClientRect();
    drop(60, 500);
    expect(elementOf("d").getBoundingClientRect()).toEqual(shown);
    expect(slotOf(root)).toBeNull();
  });

  it("lands the tile from the box it was held at, not from the place the drop gave it", () => {
    const { begin, move, drop, elementOf } = setupStandard();
    begin("d");
    move(60, 300);
    const tile = elementOf("d");
    const heldRect = tile.getBoundingClientRect();
    drop(60, 300);
    const [from, to] = (tile.animate.mock.calls as unknown as [Keyframe[]][]).at(-1)![0];
    // Its left edge starts at the held box's and ends at its new place: 905 - 0.
    expect(from).toMatchObject({ transform: "translate(905px, 0px)", height: `${heldRect.height}px` });
    expect(to).toMatchObject({ transform: "none", height: "600px" });
  });

  it("drops where a quick release is, even when no frame was drawn there", () => {
    const { api, begin, drop } = setupStandard();
    begin("d");
    window.dispatchEvent(pointer("pointermove", 700, 300));
    drop(60, 300);
    expect(leafIds(api.tree!)).toEqual(["d", "a", "b", "c"]);
  });

  it.each(["Escape", "a release near its start"])("puts every tile back on %s, with no history step", (ending) => {
    const { api, root, begin, move, drop, elementOf } = setupStandard();
    const before = api.toJSON();
    const boxes = () => ["a", "b", "c", "d"].map((id) => elementOf(id).getBoundingClientRect());
    const boxesBefore = boxes();
    const start = grab(api, "d");
    begin("d");
    move(60, 300);
    if (ending === "Escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    else drop(start.x + 10, start.y);
    expect(api.toJSON()).toEqual(before);
    expect(boxes()).toEqual(boxesBefore);
    expect(steps).toHaveLength(0);
    expectClean(root);
  });

  it("keeps a lone tile in its place", () => {
    const { api, begin, move, drop, elementOf } = setupStandard(["a"]);
    const before = elementOf("a").getBoundingClientRect();
    begin("a");
    move(60, 300);
    drop(60, 300);
    expect(elementOf("a").getBoundingClientRect()).toEqual(before);
    expect(leafIds(api.tree!)).toEqual(["a"]);
  });

  it("ends when a widget closes mid-drag, with the tiles where the layout has them", () => {
    const { api, root, begin, move, elementOf } = setupStandard();
    begin("d");
    move(60, 300);
    api.getPanel("a")!.api.close();
    flush();
    expect(["b", "c", "d"].map((id) => elementOf(id).getBoundingClientRect().width)).toEqual([396, 396, 396]);
    expectClean(root);
  });
});

describe("the decision rule", () => {
  // A real workspace: three widgets over two on the left, two stacked on the right.
  const workspace = () =>
    split("row", [
      split("col", [split("row", [leaf("a"), leaf("b"), leaf("c")], [0.3, 0.3, 0.4]), split("row", [leaf("d"), leaf("e")])], [0.62, 0.38]),
      split("col", [leaf("f"), leaf("g")]),
    ], [0.7, 0.3]);
  const arrangement = (node: Node | null): string =>
    !node ? "" : node.t === "leaf" ? node.id : `${node.dir}(${node.kids.map(arrangement).join(",")})`;

  /**
   * Grabs `dragged` by its header, takes it to `from`, and moves it to `to`
   * at `speed` px/s, one move a frame, trembling 1.5px across the path at 9Hz
   * as a hand does: the arrangements the layout went through, in order.
   */
  const sweep = (dragged: string, from: Point, to: Point, speed: number) => {
    const { api } = setup(["a", "b", "c", "d", "e", "f", "g"]);
    api.setTree(workspace());
    const panel = api.getPanel(dragged)!;
    const rect = panel.element.getBoundingClientRect();
    const grip = { x: rect.left + rect.width / 2, y: rect.top + 10 };
    startTileDrag(api, panel.api, pointer("pointerdown", grip.x, grip.y));
    const at = (x: number, y: number) => {
      window.dispatchEvent(pointer("pointermove", x, y));
      flush(1000 / 60);
    };
    for (let step = 1; step <= 12; step++) at(grip.x + ((from.x - grip.x) * step) / 12, grip.y + ((from.y - grip.y) * step) / 12);
    for (let frame = 0; frame < 40; frame++) at(from.x, from.y);
    const seen = [arrangement(api.tree)];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const nOfFrames = Math.round((length / speed) * 60);
    const across = { x: (from.y - to.y) / length, y: (to.x - from.x) / length };
    for (let frame = 0; frame <= nOfFrames + 30; frame++) {
      const fraction = Math.min(1, frame / nOfFrames);
      const tremor = 1.5 * Math.sin((2 * Math.PI * 9 * frame) / 60);
      at(from.x + (to.x - from.x) * fraction + across.x * tremor, from.y + (to.y - from.y) * fraction + across.y * tremor);
      if (arrangement(api.tree) !== seen.at(-1)) seen.push(arrangement(api.tree));
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    return seen;
  };

  // The rows' border is at y 369, the columns' at x 837; c|f|e meet at (837, 369).
  const paths: [string, Point, Point][] = [
    ["along the workspace's bottom edge into its corner", { x: 5, y: 595 }, { x: 1195, y: 595 }],
    ["up the workspace's right edge from its corner", { x: 1195, y: 595 }, { x: 1195, y: 5 }],
    ["across the right column", { x: 5, y: 145 }, { x: 1195, y: 145 }],
    ["along the rows' border", { x: 5, y: 369 }, { x: 830, y: 369 }],
    ["through the corner where c, f and e meet", { x: 600, y: 0 }, { x: 1200, y: 600 }],
    ["through the bottom left corner", { x: 0, y: 360 }, { x: 240, y: 600 }],
  ];

  it.each(paths.flatMap(([name, from, to]) => [150, 500].flatMap((speed) => ["g", "a", "e"].map((dragged) => [name, speed, dragged, from, to] as const))))(
    "takes no move back %s at %spx/s, dragging %s",
    (_, speed, dragged, from, to) => {
      const arrangements = sweep(dragged, from, to, speed);
      // A path that never turns back never returns to an arrangement it already showed.
      expect(new Set(arrangements).size).toBe(arrangements.length);
    },
  );

  it("moves the layout only once the aim has held a new drop for a dwell", () => {
    const { api } = setup();
    const before = api.tree;
    const start = grab(api, "d");
    startTileDrag(api, api.getPanel("d")!.api, pointer("pointerdown", start.x, start.y));
    window.dispatchEvent(pointer("pointermove", 60, 300));
    flush(16);
    flush(DWELL_MS - 20);
    expect(api.tree).toBe(before);
    flush(20);
    expect(leafIds(api.tree!)).toEqual(["d", "a", "b", "c"]);
  });

  it("holds a move while the aim stays near the zone that made it, however the tiles reflowed", () => {
    const { api, begin, move } = setup();
    begin("d");
    move(60, 300);
    const moved = api.tree;
    // a's left half was x 0-147 before the move; after it, a sits at 301-596 and 160 is d's own slot.
    move(160, 300);
    move(147 + HOLD_MARGIN - 1, 300);
    expect(api.tree).toBe(moved);
  });
});

describe("Escape", () => {
  it("puts the tile back in its own rect on Escape, lifted styles and all", () => {
    const { begin, move, elementOf } = setup();
    const before = elementOf("d").getBoundingClientRect();
    begin("d");
    move(60, 300);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(elementOf("d").getBoundingClientRect()).toEqual(before);
    expect(elementOf("d").style.transform).toBe("");
  });

  it("leaves nothing behind on Escape", () => {
    const { api, root, begin, move } = setup();
    const before = api.toJSON();
    begin("d");
    move(60, 300);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(api.toJSON().grid).toEqual(before.grid);
    expect(steps).toHaveLength(0);
    expectClean(root);
  });
});

describe("the sash", () => {
  it("resizes the two tiles it divides, as one history step", () => {
    const { api, root } = setup(["a", "b", "c"]);
    const sash = root.querySelectorAll(".dragon-sash")[0];
    expect(startSashDrag(api, 0, pointer("pointerdown", 396, 300))).toBe(true);
    expect(sash).toBeDefined();
    window.dispatchEvent(pointer("pointermove", 496, 300));
    window.dispatchEvent(pointer("pointerup", 496, 300, 0));
    expect(widths(api.tree!)).toEqual({ a: 496, b: 296, c: 396 });
    expect(steps).toHaveLength(1);
  });

  it("equalizes the whole layout as one history step, and records nothing when it already is", () => {
    const { api } = setup(["a", "b", "c"]);
    startSashDrag(api, 0, pointer("pointerdown", 396, 300));
    window.dispatchEvent(pointer("pointermove", 596, 300));
    window.dispatchEvent(pointer("pointerup", 596, 300, 0));
    steps.length = 0;
    equalizeLayout(api);
    expect(widths(api.tree!)).toEqual({ a: 396, b: 396, c: 396 });
    expect(steps).toHaveLength(1);
    steps.length = 0;
    api.setTree(split("row", [leaf("a"), leaf("b"), leaf("c")]));
    equalizeLayout(api);
    expect(steps).toHaveLength(0);
  });

  it("cascades: the neighbour at its minimum is no wall, the push reaches the tile behind it", () => {
    const { api } = setup(["a", "b", "c"]);
    startSashDrag(api, 0, pointer("pointerdown", 396, 300));
    // Far past b's minimum: b gives all its slack, then c gives the rest.
    window.dispatchEvent(pointer("pointermove", 1000, 300));
    const after = widths(api.tree!);
    expect(after.b).toBe(METRICS.min);
    expect(after.c).toBeLessThan(396);
    expect(after.c).toBeGreaterThan(METRICS.min);
    window.dispatchEvent(pointer("pointerup", 1000, 300, 0));
  });

  it("stops only when the whole row is at its minimum", () => {
    const { api } = setup(["a", "b", "c"]);
    startSashDrag(api, 0, pointer("pointerdown", 396, 300));
    window.dispatchEvent(pointer("pointermove", 5000, 300));
    expect(widths(api.tree!)).toEqual({ a: 1008, b: 90, c: 90 });
    window.dispatchEvent(pointer("pointerup", 5000, 300, 0));
  });

  it("puts the sizes back on Escape with no history step", () => {
    const { api } = setup(["a", "b"]);
    const before = api.toJSON();
    startSashDrag(api, 0, pointer("pointerdown", 600, 300));
    window.dispatchEvent(pointer("pointermove", 700, 300));
    const tile = api.getPanel("a")!.element;
    const drawn = vi.mocked(tile.animate).mock.calls.length;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(api.toJSON().grid).toEqual(before.grid);
    // The tiles glide back rather than jump.
    expect(vi.mocked(tile.animate).mock.calls.length).toBeGreaterThan(drawn);
    expect(steps).toHaveLength(0);
  });

  it("is a pure function of the pointer: the push never accumulates drift", () => {
    const { api } = setup(["a", "b"]);
    startSashDrag(api, 0, pointer("pointerdown", 600, 300));
    window.dispatchEvent(pointer("pointermove", 700, 300));
    const once = widths(api.tree!);
    window.dispatchEvent(pointer("pointermove", 650, 300));
    window.dispatchEvent(pointer("pointermove", 700, 300));
    expect(widths(api.tree!)).toEqual(once);
    window.dispatchEvent(pointer("pointerup", 700, 300, 0));
  });
});

describe("the corner split", () => {
  /** What the workspace hands Dragon: the widget is opened at the edge the corner asks for. */
  const split = (api: ReturnType<typeof setup>["api"], id: string, corner: Corner, at: Point) => {
    const open = (edge: "left" | "right" | "top" | "bottom") =>
      api.addPanel({
        id: "e",
        component: "data",
        position: { referencePanel: id, direction: edge === "top" ? "above" : edge === "bottom" ? "below" : edge },
      }).id;
    return startCornerDrag(api, id, pointer("pointerdown", at.x, at.y), open, corner);
  };

  it("opens a widget against the corner it is pulled from, on the drag's own axis", () => {
    const { api } = setup();
    expect(split(api, "d", "bottom-right", { x: 1199, y: 599 })).toBe(true);
    window.dispatchEvent(pointer("pointermove", 1099, 599));
    window.dispatchEvent(pointer("pointerup", 1099, 599, 0));
    expect(leafIds(api.tree!)).toEqual(["a", "b", "c", "d", "e"]);
    expect(api.getPanel("e")).toBeDefined();
    expect(widths(api.tree!).e).toBeGreaterThan(0);
    expect(steps).toHaveLength(1);
  });

  it("leaves the new boundary under the pointer, wherever the drag started", () => {
    const { api } = setup();
    split(api, "d", "bottom-right", { x: 1199, y: 599 });
    window.dispatchEvent(pointer("pointermove", 1000, 599));
    window.dispatchEvent(pointer("pointerup", 1000, 599, 0));
    const rects = layout(api.tree!, BOX, METRICS).rects;
    const boundary = (rects.d.left + rects.d.width + rects.e.left) / 2;
    expect(boundary).toBeCloseTo(1000, 0);
  });

  it("puts the new widget on the left when the left corner is the one pulled", () => {
    const { api } = setup();
    expect(split(api, "d", "top-left", { x: 905, y: 1 })).toBe(true);
    window.dispatchEvent(pointer("pointermove", 1005, 1));
    window.dispatchEvent(pointer("pointerup", 1005, 1, 0));
    expect(leafIds(api.tree!)).toEqual(["a", "b", "c", "e", "d"]);
  });

  it("splits along the other axis when the drag runs that way", () => {
    const { api } = setup();
    split(api, "d", "bottom-right", { x: 1199, y: 599 });
    window.dispatchEvent(pointer("pointermove", 1199, 499));
    window.dispatchEvent(pointer("pointerup", 1199, 499, 0));
    expect(api.tree).toMatchObject({ t: "split", dir: "row" });
    expect(leafIds(api.tree!)).toEqual(["a", "b", "c", "d", "e"]);
    const rects = layout(api.tree!, BOX, METRICS).rects;
    expect(rects.e.top).toBeGreaterThan(rects.d.top);
  });

  it("opens nothing until the widget would reach its minimum, and outlines it meanwhile", () => {
    const { api, root } = setup();
    const before = api.toJSON();
    split(api, "d", "bottom-right", { x: 1199, y: 599 });
    window.dispatchEvent(pointer("pointermove", 1150, 599));
    expect(api.getPanel("e")).toBeUndefined();
    const guide = root.querySelectorAll(".dragon-split-guide");
    expect(guide).toHaveLength(1);
    expect(guide[0].style.left).toBe("1150px");
    window.dispatchEvent(pointer("pointerup", 1150, 599, 0));
    expect(root.querySelectorAll(".dragon-split-guide")).toHaveLength(0);
    expect(api.toJSON().grid).toEqual(before.grid);
    expect(steps).toHaveLength(0);
  });

  it("opens the widget with its boundary under the pointer, never at its minimum away from it", () => {
    const { api, root } = setup();
    split(api, "d", "bottom-right", { x: 1199, y: 599 });
    window.dispatchEvent(pointer("pointermove", 1150, 599));
    window.dispatchEvent(pointer("pointermove", 1080, 599));
    expect(root.querySelectorAll(".dragon-split-guide")).toHaveLength(0);
    const rects = layout(api.tree!, BOX, METRICS).rects;
    expect((rects.d.left + rects.d.width + rects.e.left) / 2).toBeCloseTo(1080, 0);
    window.dispatchEvent(pointer("pointerup", 1080, 599, 0));
  });

  it("closes the widget it opened and leaves no step on Escape", () => {
    const { api } = setup();
    const before = api.toJSON();
    split(api, "d", "bottom-right", { x: 1199, y: 599 });
    window.dispatchEvent(pointer("pointermove", 1099, 599));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(api.getPanel("e")).toBeUndefined();
    expect(api.toJSON().grid).toEqual(before.grid);
    expect(steps).toHaveLength(0);
  });
  it("closes the widget it opened and frees the layout when the window loses focus mid-drag", () => {
    const { api } = setup();
    const before = api.toJSON();
    split(api, "d", "bottom-right", { x: 1199, y: 599 });
    window.dispatchEvent(pointer("pointermove", 1099, 599));
    window.dispatchEvent(new Event("blur"));
    expect(api.getPanel("e")).toBeUndefined();
    expect(api.toJSON().grid).toEqual(before.grid);
    expect(split(api, "d", "bottom-right", { x: 1199, y: 599 })).toBe(true);
    window.dispatchEvent(pointer("pointerup", 1199, 599, 0));
  });
});

describe("a tile made for the drag", () => {
  it("puts back every share of the layout it was made in when discarded", () => {
    const { api } = setup();
    api.setTree(split("row", [leaf("a"), leaf("b"), leaf("c"), leaf("d")], [0.1, 0.2, 0.3, 0.4]));
    const before = api.toJSON();
    const made = api.addPanel({ id: "e", component: "data", position: { referencePanel: "d", direction: "right" } });
    expect(startTileDrag(api, made.api, pointer("pointerdown", 600, 20), { before, discardOnCancel: true })).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(api.getPanel("e")).toBeUndefined();
    expect(api.toJSON().grid).toEqual(before.grid);
  });
});

describe("the gesture's guards", () => {
  it("refuses a second gesture while one is in flight", () => {
    const { api, begin, move } = setup();
    begin("d");
    move(400, 300);
    const other = api.getPanel("a")!;
    expect(startTileDrag(api, other.api, pointer("pointerdown", 100, 20))).toBe(false);
  });

  it("refuses to drag while a tile is maximized", () => {
    const { api, begin } = setup();
    api.getPanel("a")!.api.maximize();
    expect(begin("d")).toBe(false);
  });

  it("does nothing before the pointer passes the threshold", () => {
    const { api, root, begin } = setup();
    const before = api.toJSON();
    begin("d");
    window.dispatchEvent(pointer("pointermove", grab(api, "d").x + 1, grab(api, "d").y));
    flush();
    expect(api.toJSON().grid).toEqual(before.grid);
    window.dispatchEvent(pointer("pointerup", 0, 0, 0));
    expectClean(root);
  });
});
