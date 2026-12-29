import { describe, expect, test } from "vitest";
import {
  approach,
  floatingRect,
  glideFrames,
  grabOf,
  isSameRect,
} from "./flip";

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
});

describe("isSameRect", () => {
  test("is true for sub-pixel changes", () => {
    expect(isSameRect(rect(0, 0, 400, 300), rect(0.2, 0, 400.3, 300))).toBe(true);
  });

  test("is false once the rect moves or resizes", () => {
    expect(isSameRect(rect(0, 0, 400, 300), rect(10, 0, 400, 300))).toBe(false);
    expect(isSameRect(rect(0, 0, 400, 300), rect(0, 0, 410, 300))).toBe(false);
  });
});

describe("glideFrames", () => {
  test("starts where the tile was drawn and resizes instead of scaling", () => {
    expect(glideFrames(rect(0, 0, 400, 300), rect(100, 50, 200, 600))).toEqual([
      { transform: "translate(-100px, -50px)", width: "400px", height: "300px" },
      { transform: "none", width: "200px", height: "600px" },
    ]);
  });
});

describe("floatingRect", () => {
  test("keeps the grabbed point under the pointer as the tile resizes", () => {
    const grab = grabOf(rect(100, 100, 400, 300), { x: 200, y: 110 });

    expect(floatingRect({ x: 600, y: 410 }, grab, { width: 200, height: 100 })).toEqual(
      rect(550, 400, 200, 100),
    );
  });

  test("keeps the pointer inside a tile shorter than the grab offset", () => {
    const grab = { fractionX: 0, offsetY: 50 };

    expect(floatingRect({ x: 0, y: 100 }, grab, { width: 100, height: 20 }).top).toBe(80);
  });
});

describe("approach", () => {
  test("eases toward the target without overshooting", () => {
    const halfway = approach({ width: 100, height: 100 }, { width: 200, height: 0 }, Math.LN2, 1);

    expect(halfway.width).toBeCloseTo(150);
    expect(halfway.height).toBeCloseTo(50);
  });

  test("stays put when no time has passed", () => {
    expect(approach({ width: 100, height: 100 }, { width: 200, height: 0 }, -5, 1)).toEqual({
      width: 100,
      height: 100,
    });
  });
});
