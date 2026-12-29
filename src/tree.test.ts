import {
  containersAt,
  equalize,
  flatten,
  fits,
  give,
  insert,
  insertAtRoot,
  layout,
  leaf,
  leafIds,
  minSpan,
  nodeAt,
  normalize,
  reorder,
  parentDirOf,
  remove,
  resizeSash,
  split,
  swap,
  type Edge,
  type Metrics,
  type Node,
} from "./tree";
import { describe, expect, it } from "vitest";

const BOX = { left: 0, top: 0, width: 1000, height: 600 };
const FLAT: Metrics = { gap: 0, min: 100 };

const row3 = (): Node => split("row", [leaf("a"), leaf("b"), leaf("c")], [1 / 3, 1 / 3, 1 / 3]);

const widths = (node: Node, metrics = FLAT) => {
  const { rects } = layout(node, BOX, metrics);
  return Object.fromEntries(Object.entries(rects).map(([id, rect]) => [id, Math.round(rect.width)]));
};

describe("flatten", () => {
  it("drops a split with one child", () => {
    expect(flatten(split("row", [leaf("a")]))).toEqual(leaf("a"));
  });

  it("absorbs a child of its own direction, keeping its share of the span", () => {
    const nested = split("row", [leaf("a"), split("row", [leaf("b"), leaf("c")], [0.5, 0.5])], [0.5, 0.5]);
    expect(flatten(nested)).toEqual({ t: "split", dir: "row", kids: [leaf("a"), leaf("b"), leaf("c")], sizes: [0.5, 0.25, 0.25] });
  });

  it("keeps a cross split nested", () => {
    const nested = split("row", [leaf("a"), split("col", [leaf("b"), leaf("c")])]);
    expect(flatten(nested)).toEqual(nested);
  });
});

describe("insert", () => {
  it("becomes a sibling when the target's split runs along the edge, halving the target's share", () => {
    expect(widths(insert(row3(), "a", "right", "d"))).toEqual({ a: 167, d: 167, b: 333, c: 333 });
  });

  it("splits the target in its own slot across the axis", () => {
    const tree = insert(row3(), "b", "bottom", "d");
    expect(parentDirOf(tree, "d")).toBe("col");
    expect(widths(tree)).toEqual({ a: 333, b: 333, d: 333, c: 333 });
  });

  it("leaves every other tile where it was", () => {
    const before = widths(row3());
    const after = widths(insert(row3(), "a", "right", "d"));
    expect([after.b, after.c]).toEqual([before.b, before.c]);
  });

  it("puts a tile against the whole workspace", () => {
    const tree = insertAtRoot(row3(), "left", "d", 0.25);
    expect(parentDirOf(tree, "d")).toBe("row");
    expect(leafIds(tree)).toEqual(["d", "a", "b", "c"]);
    expect(widths(tree).d).toBe(250);
  });

  it("makes the first tile the whole workspace", () => {
    expect(insertAtRoot(null, "left", "a")).toEqual(leaf("a"));
  });
});

describe("remove", () => {
  it("gives the space to its siblings in proportion", () => {
    const tree = split("row", [leaf("a"), leaf("b"), leaf("c")], [0.5, 0.2, 0.3]);
    expect(widths(remove(tree, "b")!)).toEqual({ a: 625, c: 375 });
  });

  it("flattens the split it empties, keeping the others' geometry", () => {
    const tree = split("row", [leaf("a"), split("col", [leaf("b"), leaf("c")]), leaf("d")], [0.4, 0.3, 0.3]);
    const after = remove(tree, "c")!;
    expect(leafIds(after)).toEqual(["a", "b", "d"]);
    expect(widths(after)).toEqual({ a: 400, b: 300, d: 300 });
  });

  it("empties the workspace with the last tile", () => {
    expect(remove(leaf("a"), "a")).toBeNull();
  });
});

describe("swap", () => {
  it("exchanges two tiles and nothing else", () => {
    const before = widths(row3());
    const after = widths(swap(row3(), "a", "c"));
    expect(after).toEqual({ ...before, a: before.c, c: before.a });
  });
});

describe("containersAt", () => {
  // A column of es and nq beside orb, beside positions.
  const workspace = () => split("row", [split("col", [leaf("es"), leaf("nq")]), leaf("orb"), leaf("positions")]);

  it("gives the column whose inner edge the tile shares", () => {
    expect(containersAt(workspace(), "es", "right")).toEqual([split("col", [leaf("es"), leaf("nq")])]);
  });

  it("gives nothing at the workspace's own edge, nor across the split", () => {
    expect(containersAt(workspace(), "es", "left")).toEqual([]);
    expect(containersAt(workspace(), "es", "bottom")).toEqual([]);
    expect(containersAt(workspace(), "orb", "left")).toEqual([]);
  });

  it("lets insert stand a tile beside the container", () => {
    const tree = insert(workspace(), "es", "right", "x", 1);
    expect(leafIds(tree)).toEqual(["es", "nq", "x", "orb", "positions"]);
    expect(tree.t === "split" && tree.kids[0]).toEqual(split("col", [leaf("es"), leaf("nq")]));
  });
});

describe("equalize", () => {
  it("shares every split equally, all the way down", () => {
    const tree = split("row", [split("col", [leaf("a"), leaf("b")], [0.8, 0.2]), leaf("c")], [0.3, 0.7]);
    expect(equalize(tree)).toEqual(split("row", [split("col", [leaf("a"), leaf("b")], [0.5, 0.5]), leaf("c")], [0.5, 0.5]));
  });
});

describe("reorder", () => {
  it("moves a tile past its siblings, every tile keeping its share", () => {
    const column = split("col", [leaf("nq"), leaf("orb"), leaf("positions")], [0.5, 0.3, 0.2]);
    expect(reorder(column, "positions", "orb", "top")).toEqual(
      split("col", [leaf("nq"), leaf("positions"), leaf("orb")], [0.5, 0.2, 0.3]),
    );
    expect(reorder(column, "nq", "positions", "bottom")).toEqual(
      split("col", [leaf("orb"), leaf("positions"), leaf("nq")], [0.3, 0.2, 0.5]),
    );
  });

  it("refuses tiles that are not siblings along the edge's axis", () => {
    const column = split("col", [leaf("a"), leaf("b")]);
    expect(reorder(column, "a", "b", "left")).toBeNull();
    expect(reorder(split("row", [column, leaf("c")]), "a", "c", "left")).toBeNull();
  });
});

describe("minSpan", () => {
  it("sums along the axis, with the gaps", () => {
    expect(minSpan(row3(), "row", { gap: 10, min: 100 })).toBe(320);
  });

  it("takes the largest across it", () => {
    expect(minSpan(row3(), "col", { gap: 10, min: 100 })).toBe(100);
  });

  it("counts a nested column as the sum of its own minimums", () => {
    const tree = split("row", [leaf("a"), split("col", [leaf("b"), leaf("c")])]);
    expect(minSpan(tree, "col", { gap: 10, min: 100 })).toBe(210);
  });
});

describe("resize", () => {
  const sash = (index: number) => ({ path: [] as number[], index });

  it("moves share between the two tiles the sash divides", () => {
    const after = resizeSash(row3(), sash(0), 100, BOX, FLAT);
    expect(widths(after)).toEqual({ a: 433, b: 233, c: 333 });
  });

  it("cascades: the neighbour at its minimum is not a wall, the push reaches the tile behind it", () => {
    const after = resizeSash(row3(), sash(0), 400, BOX, FLAT);
    const sizes = widths(after);
    expect(sizes.b).toBe(100);
    // 333 of slack came from b, the remaining 167 of the push from c.
    expect(sizes.c).toBe(167);
    expect(sizes.a).toBe(733);
  });

  it("stops when the whole row is at minimum", () => {
    const after = resizeSash(row3(), sash(0), 5000, BOX, FLAT);
    expect(widths(after)).toEqual({ a: 800, b: 100, c: 100 });
  });

  it("pushes the other way too", () => {
    const after = resizeSash(row3(), sash(1), -5000, BOX, FLAT);
    expect(widths(after)).toEqual({ a: 100, b: 100, c: 800 });
  });

  it("resizes a nested split in its own box", () => {
    const tree = split("row", [leaf("a"), split("col", [leaf("b"), leaf("c")], [0.5, 0.5])], [0.5, 0.5]);
    const after = resizeSash(tree, { path: [1], index: 0 }, 60, BOX, FLAT);
    const { rects } = layout(after, BOX, FLAT);
    expect(Math.round(rects.b.height)).toBe(360);
    expect(Math.round(rects.c.height)).toBe(240);
    expect(Math.round(rects.a.width)).toBe(500);
  });

  it("counts a nested subtree's minimum along the axis, not one tile's", () => {
    // The column needs two tiles' worth of height, so a vertical push into it stops sooner.
    const tree = split("col", [leaf("a"), split("row", [leaf("b"), leaf("c")])], [0.5, 0.5]);
    const after = resizeSash(tree, { path: [], index: 0 }, 5000, BOX, FLAT);
    const { rects } = layout(after, BOX, FLAT);
    expect(Math.round(rects.a.height)).toBe(500);
    expect(Math.round(rects.b.height)).toBe(100);
  });
});

describe("give", () => {
  it("hands back what the row could give, no more", () => {
    expect(give([0.5, 0.5], [0.4, 0.4], 0, 0.3)).toEqual([0.6, 0.4]);
  });

  it("leaves the sizes alone when there is no slack", () => {
    expect(give([0.5, 0.5], [0.5, 0.5], 0, 0.3)).toEqual([0.5, 0.5]);
  });
});

describe("layout", () => {
  it("takes the gaps out of the span before sharing it", () => {
    const { rects } = layout(row3(), BOX, { gap: 10, min: 90 });
    expect(Math.round(rects.a.width)).toBe(327);
    expect(Math.round(rects.c.left + rects.c.width)).toBe(1000);
  });

  it("gives one sash per pair of children, in the split's direction", () => {
    const { sashes } = layout(split("col", [leaf("a"), leaf("b")]), BOX, { gap: 10, min: 90 });
    expect(sashes).toHaveLength(1);
    expect(sashes[0]).toMatchObject({ path: [], index: 0, dir: "col" });
    expect(sashes[0].rect).toMatchObject({ left: 0, width: 1000, height: 10 });
  });

  it("is lossless across container sizes: the shares do not drift", () => {
    const tree = resizeSash(row3(), { path: [], index: 0 }, 100, BOX, FLAT);
    const wide = layout(tree, { ...BOX, width: 2000 }, FLAT).rects;
    expect(Math.round(wide.a.width)).toBe(867);
  });

  it("says when the tiles no longer fit", () => {
    expect(fits(row3(), BOX, FLAT)).toBe(true);
    expect(fits(row3(), { ...BOX, width: 200 }, FLAT)).toBe(false);
  });
});

describe("queries", () => {
  it("walks a path", () => {
    const tree = split("row", [leaf("a"), split("col", [leaf("b"), leaf("c")])]);
    expect(nodeAt(tree, [1, 0])).toEqual(leaf("b"));
    expect(nodeAt(tree, [9])).toBeNull();
  });
});

describe("one arrangement, one tree", () => {
  const EDGES: Edge[] = ["left", "right", "top", "bottom"];

  /** A deterministic pseudo-random sequence, so a failure is reproducible. */
  const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

  const sequence = (seed: number) => {
    const next = random(seed);
    let tree: Node | null = leaf("w0");
    let count = 1;
    for (let step = 0; step < 40; step += 1) {
      const ids: string[] = tree ? leafIds(tree) : [];
      const pick = () => ids[Math.floor(next() * ids.length)];
      const roll = next();
      if (!tree || roll < 0.45) {
        const id = `w${count++}`;
        tree = tree && ids.length ? insert(tree, pick(), EDGES[Math.floor(next() * 4)], id) : insertAtRoot(tree, "right", id);
      } else if (roll < 0.65 && ids.length > 1) {
        tree = remove(tree, pick());
      } else if (roll < 0.85 && ids.length > 1) {
        tree = swap(tree, pick(), pick());
      } else {
        const { sashes } = layout(tree, BOX, FLAT);
        if (sashes.length) {
          const sash = sashes[Math.floor(next() * sashes.length)];
          tree = resizeSash(tree, sash, (next() - 0.5) * 2000, BOX, FLAT);
        }
      }
    }
    return tree;
  };

  const invariants = (node: Node): void => {
    if (node.t === "leaf") return;
    expect(node.kids.length).toBeGreaterThan(1);
    expect(node.kids.length).toBe(node.sizes.length);
    expect(node.sizes.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1, 9);
    node.kids.forEach((kid) => {
      if (kid.t === "split") expect(kid.dir).not.toBe(node.dir);
      invariants(kid);
    });
  };

  it("keeps the invariants through any sequence of operations", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const tree = sequence(seed);
      expect(tree).not.toBeNull();
      invariants(tree!);
      // No tile is lost or duplicated.
      const ids = leafIds(tree!);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("is already canonical, so flatten is a no-op", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const tree = sequence(seed)!;
      expect(flatten(tree)).toEqual(tree);
    }
  });

  it("normalizes an empty share list to equal shares", () => {
    expect(normalize([0, 0])).toEqual([0.5, 0.5]);
  });
});
