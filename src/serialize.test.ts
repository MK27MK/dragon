import { readGrid, readPanelIds, writeGrid, type SerializedLayout } from "./serialize";
import { layout, leafIds, type Node } from "./tree";
import { describe, expect, it } from "vitest";

const BOX = { left: 0, top: 0, width: 1200, height: 600 };
const GAP = 6;
const METRICS = { gap: GAP, min: 90 };

const leaf = (id: string, size?: number) => ({ type: "leaf" as const, data: { id, views: [id], activeView: id }, ...(size !== undefined && { size }) });

/**
 * A workspace as dockview 5 saves it: it serializes *rendered* child sizes,
 * so four tiles across 1200px with a 6px gap are 295.5 each —
 * (1200 - 3 * 6) / 4. Dragon reads a child's share as its size over its
 * siblings' sum, so the rendered geometry comes back exactly.
 */
const SAVED: SerializedLayout = {
  grid: {
    width: 1200,
    height: 600,
    orientation: "HORIZONTAL",
    root: { type: "branch", size: 600, data: [leaf("a", 295.5), leaf("b", 295.5), leaf("c", 295.5), leaf("d", 295.5)] },
  },
  panels: Object.fromEntries(["a", "b", "c", "d"].map((id) => [id, { id, contentComponent: "data", params: { style: "old" } }])),
  activeGroup: "b",
};

/** The same workspace with a nested column, as a saved split workspace has it. */
const NESTED: SerializedLayout = {
  grid: {
    width: 1000,
    height: 600,
    orientation: "HORIZONTAL",
    root: {
      type: "branch",
      size: 600,
      data: [
        leaf("a", 497),
        { type: "branch", size: 497, data: [leaf("b", 297), leaf("c", 297)] },
      ],
    },
  },
  panels: { a: { id: "a" }, b: { id: "b" }, c: { id: "c" } },
};

describe("the saved layout document", () => {
  it("opens with the geometry the app saved, to the pixel", () => {
    const tree = readGrid(SAVED)!;
    const { rects } = layout(tree, BOX, METRICS);
    expect(Object.keys(rects)).toEqual(["a", "b", "c", "d"]);
    for (const id of ["a", "b", "c", "d"]) expect(rects[id].width).toBeCloseTo(295.5, 6);
    expect(rects.a.left).toBe(0);
    expect(rects.b.left).toBeCloseTo(301.5, 6);
    expect(rects.d.left + rects.d.width).toBeCloseTo(1200, 6);
  });

  it("reads a nested split as a cross split, at the saved sizes", () => {
    const tree = readGrid(NESTED)!;
    const { rects } = layout(tree, { ...BOX, width: 1000 }, METRICS);
    expect(rects.a.width).toBeCloseTo(497, 6);
    expect(rects.b.height).toBeCloseTo(297, 6);
    expect(rects.c.top).toBeCloseTo(303, 6);
  });

  it("round trips: what Dragon writes, Dragon reads back as the same geometry", () => {
    const tree = readGrid(NESTED)!;
    const written = writeGrid(tree, { ...BOX, width: 1000 }, GAP);
    const again = readGrid({ ...NESTED, grid: written })!;
    expect(layout(again, { ...BOX, width: 1000 }, METRICS)).toEqual(layout(tree, { ...BOX, width: 1000 }, METRICS));
  });

  it("writes the shape the storage and the migrations read: a branch root, one view per leaf", () => {
    const written = writeGrid(readGrid(NESTED), { ...BOX, width: 1000 }, GAP);
    expect(written.orientation).toBe("HORIZONTAL");
    expect(written.root.type).toBe("branch");
    const [first] = (written.root as { data: { type: string; data: { views: string[]; activeView: string } }[] }).data;
    expect(first).toMatchObject({ type: "leaf", data: { views: ["a"], activeView: "a" } });
  });

  it("wraps a lone tile in a branch, as the grid root has always been one", () => {
    const written = writeGrid(readGrid({ ...NESTED, grid: { ...NESTED.grid, root: { type: "branch", data: [leaf("a")] } } }), BOX, GAP);
    expect(written.root).toMatchObject({ type: "branch" });
    expect((written.root as { data: unknown[] }).data).toHaveLength(1);
  });

  it("holds no tile for an empty workspace", () => {
    expect(readGrid({ ...SAVED, grid: { ...SAVED.grid, root: { type: "branch", data: [] } } })).toBeNull();
    expect(writeGrid(null, BOX, GAP).root).toEqual({ type: "branch", data: [] });
  });

  it("lists the widgets a saved layout holds, in layout order", () => {
    expect(readPanelIds(NESTED)).toEqual(["a", "b", "c"]);
  });

  it("opens a leaf that held a tab stack as tiles, so no widget is lost", () => {
    const stacked: SerializedLayout = {
      ...NESTED,
      grid: { ...NESTED.grid, root: { type: "branch", data: [{ type: "leaf", data: { id: "g", views: ["one", "two"], activeView: "two" } }] } },
    };
    const tree = readGrid(stacked)!;
    expect(leafIds(tree)).toEqual(["two", "one"]);
  });

  it("falls back to a leaf's group id when it lists no view", () => {
    const bare: SerializedLayout = {
      ...NESTED,
      grid: { ...NESTED.grid, root: { type: "branch", data: [{ type: "leaf", data: { id: "only" } }] } },
    };
    expect(readGrid(bare)).toEqual({ t: "leaf", id: "only" } satisfies Node);
  });

  it("shares a split equally when the document holds no sizes", () => {
    const sizeless: SerializedLayout = {
      ...NESTED,
      grid: { ...NESTED.grid, root: { type: "branch", data: [leaf("a"), leaf("b")] } },
    };
    const { rects } = layout(readGrid(sizeless)!, BOX, METRICS);
    expect(rects.a.width).toBe(rects.b.width);
  });
});
