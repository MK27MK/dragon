import { describe, expect, test } from "vitest";
import {
  CONTAINER_STRIP,
  MIN_ZONE,
  dragHand,
  dropZones,
  zoneAt,
  type DropZone,
  type Point,
  type Rect,
  type Tile,
} from "./drop-target";

const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height });

const container = rect(0, 0, 1000, 600);
const tiles: Tile[] = [
  { id: "a", rect: rect(0, 0, 500, 600), dir: "row" },
  { id: "b", rect: rect(500, 0, 500, 600), dir: "row" },
];
const middle = { x: 500, y: 300 };
const zonesOf = (all: readonly Tile[] = tiles, start: Point = { x: 250, y: 300 }) =>
  dropZones({ tiles: all, draggedId: "a", container, start, rootBand: 20 });
/** The placement under a hand (and a pointer at the same place unless given). */
const at = (zones: readonly DropZone[], hand: Point, pointer: Point = hand) => zoneAt(zones, pointer, hand)?.placement;

describe("a tile's zones", () => {
  test("split along the row by halves, and across it by a quarter at the top and the bottom", () => {
    const zones = zonesOf();
    expect(at(zones, { x: 740, y: 300 }, middle)).toEqual({ tileId: "b", edge: "left" });
    expect(at(zones, { x: 760, y: 300 }, middle)).toEqual({ tileId: "b", edge: "right" });
    expect(at(zones, { x: 900, y: 140 }, middle)).toEqual({ tileId: "b", edge: "top" });
    expect(at(zones, { x: 900, y: 160 }, middle)).toEqual({ tileId: "b", edge: "right" });
    expect(at(zones, { x: 900, y: 460 }, middle)).toEqual({ tileId: "b", edge: "bottom" });
  });

  test("split along a column by halves, and across it by a quarter at each side", () => {
    const zones = zonesOf([tiles[0], { id: "b", rect: rect(500, 0, 400, 600), dir: "col" }]);
    expect(at(zones, { x: 700, y: 290 }, middle)).toEqual({ tileId: "b", edge: "top" });
    expect(at(zones, { x: 700, y: 310 }, middle)).toEqual({ tileId: "b", edge: "bottom" });
    expect(at(zones, { x: 590, y: 50 }, middle)).toEqual({ tileId: "b", edge: "left" });
    expect(at(zones, { x: 810, y: 50 }, middle)).toEqual({ tileId: "b", edge: "right" });
  });

  test("keep the layout over the dragged tile's own slot", () => {
    expect(zoneAt(zonesOf(), middle, { x: 250, y: 300 })).toMatchObject({ placement: null, aim: "hand" });
  });

  test("put the outermost container nearest the edge, one strip each, while the tile keeps half the depth", () => {
    const zones = zonesOf([tiles[0], { id: "b", rect: rect(500, 0, 500, 600), dir: "row", levels: { right: 2, top: 9 } }]);
    expect(at(zones, { x: 1000 - CONTAINER_STRIP / 2, y: 300 }, middle)).toEqual({ tileId: "b", edge: "right", level: 2 });
    expect(at(zones, { x: 1000 - 1.5 * CONTAINER_STRIP, y: 300 }, middle)).toEqual({ tileId: "b", edge: "right", level: 1 });
    expect(at(zones, { x: 1000 - 2.5 * CONTAINER_STRIP, y: 300 }, middle)).toEqual({ tileId: "b", edge: "right" });
    // The top band is 150px deep: two strips fit in its outer half, the outermost two of nine containers.
    expect(at(zones, { x: 750, y: CONTAINER_STRIP / 2 }, middle)).toEqual({ tileId: "b", edge: "top", level: 9 });
    expect(at(zones, { x: 750, y: 1.5 * CONTAINER_STRIP }, middle)).toEqual({ tileId: "b", edge: "top", level: 8 });
    expect(at(zones, { x: 750, y: 2.5 * CONTAINER_STRIP }, middle)).toEqual({ tileId: "b", edge: "top" });
  });

  test("partition every tile, one zone a pixel, none thinner than MIN_ZONE", () => {
    const layouts: Tile[][] = [
      [tiles[0], { id: "b", rect: rect(500, 0, 500, 600), dir: "row", levels: { left: 1, right: 2, top: 1, bottom: 3 } }],
      [tiles[0], { id: "b", rect: rect(500, 0, 3 * MIN_ZONE, 600), dir: "col", levels: { top: 2 } }],
      [tiles[0], { id: "b", rect: rect(500, 0, 500, 3 * MIN_ZONE), dir: "row", levels: { left: 2, bottom: 1 } }],
    ];
    for (const layout of layouts) {
      const target = layout[1];
      const zones = zonesOf(layout).filter((zone) => zone.aim === "hand" && zone.placement?.tileId === "b");
      for (const zone of zones) expect(Math.min(zone.rect.width, zone.rect.height)).toBeGreaterThanOrEqual(MIN_ZONE - 1e-9);
      for (let x = target.rect.left + 0.5; x < target.rect.left + target.rect.width; x += 7)
        for (let y = target.rect.top + 0.5; y < target.rect.top + target.rect.height; y += 7) {
          const nOfZones = zones.filter(({ rect: r }) => x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height).length;
          expect(nOfZones).toBe(1);
        }
    }
  });
});

describe("the workspace's zones", () => {
  test("take a band at each edge, tested with the pointer, and reach past the workspace", () => {
    const zones = zonesOf();
    expect(at(zones, middle, { x: 995, y: 300 })).toEqual({ tileId: null, edge: "right" });
    expect(at(zones, middle, { x: 1300, y: 300 })).toEqual({ tileId: null, edge: "right" });
    expect(at(zones, middle, { x: 600, y: 4 })).toEqual({ tileId: null, edge: "top" });
    expect(zoneAt(zones, { x: 600, y: 4 }, middle)?.aim).toBe("pointer");
  });

  test("leave the corners to no edge: inside, the tile under the hand decides, outside nothing does", () => {
    expect(at(zonesOf(), { x: 995, y: 595 })).toEqual({ tileId: "b", edge: "bottom" });
    expect(zoneAt(zonesOf(), { x: 1200, y: -50 }, { x: 1200, y: -50 })).toBeNull();
  });

  test("take only the band the pointer pushed towards an edge the drag started next to", () => {
    const fromHeader = zonesOf(tiles, { x: 250, y: 12 });
    // Started 12px from the top: the top band is the 2px the pointer pushes past half a band.
    expect(at(fromHeader, middle, { x: 900, y: 12 })).not.toMatchObject({ tileId: null });
    expect(at(fromHeader, middle, { x: 900, y: 1 })).toEqual({ tileId: null, edge: "top" });
    expect(at(fromHeader, middle, { x: 900, y: -40 })).toEqual({ tileId: null, edge: "top" });
  });

  test("win over the tile under the hand", () => {
    expect(at(zonesOf(), { x: 750, y: 300 }, { x: 995, y: 300 })).toEqual({ tileId: null, edge: "right" });
  });
});

describe("dragHand", () => {
  test("hangs the tile's centre from the pointer, at most 120px away", () => {
    const tileAtStart = rect(0, 0, 500, 600);
    expect(dragHand({ x: 250, y: 300 }, tileAtStart, { x: 700, y: 300 })).toEqual({ x: 700, y: 300 });
    expect(dragHand({ x: 120, y: 15 }, tileAtStart, { x: 620, y: 15 })).toEqual({ x: 740, y: 135 });
  });
});
