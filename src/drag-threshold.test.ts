import { describe, expect, test } from "vitest";
import { DRAG_START_DISTANCE, hasDragStarted } from "./drag-threshold";

const START = { x: 100, y: 100 };

describe("hasDragStarted", () => {
  test("is false while the pointer has not moved", () => {
    expect(hasDragStarted(START, START)).toBe(false);
  });

  test("is false just short of the start distance", () => {
    const pointer = { x: START.x + DRAG_START_DISTANCE - 1, y: START.y };

    expect(hasDragStarted(START, pointer)).toBe(false);
  });

  test("is true once the pointer reaches the start distance", () => {
    const pointer = { x: START.x, y: START.y - DRAG_START_DISTANCE };

    expect(hasDragStarted(START, pointer)).toBe(true);
  });

  test("measures diagonal movement as a straight line", () => {
    const pointer = { x: START.x + 3, y: START.y + 3 };

    expect(hasDragStarted(START, pointer)).toBe(true);
  });
});
