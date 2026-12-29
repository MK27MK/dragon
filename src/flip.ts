import type { Point, Rect } from "./drop-target";

export type Size = { width: number; height: number };
export type Grab = { fractionX: number; offsetY: number };

const SUBPIXEL = 0.5;

export const isSameRect = (a: Rect, b: Rect) =>
  Math.abs(a.left - b.left) < SUBPIXEL &&
  Math.abs(a.top - b.top) < SUBPIXEL &&
  Math.abs(a.width - b.width) < SUBPIXEL &&
  Math.abs(a.height - b.height) < SUBPIXEL;

const px = (value: number) => `${value}px`;

export const glideFrames = (before: Rect, after: Rect): Keyframe[] => [
  {
    transform: `translate(${px(before.left - after.left)}, ${px(before.top - after.top)})`,
    width: px(before.width),
    height: px(before.height),
  },
  { transform: "none", width: px(after.width), height: px(after.height) },
];

export const grabOf = (tile: Rect, pointer: Point): Grab => ({
  fractionX: (pointer.x - tile.left) / tile.width,
  offsetY: pointer.y - tile.top,
});

export const floatingRect = (pointer: Point, grab: Grab, { width, height }: Size): Rect => ({
  left: pointer.x - grab.fractionX * width,
  top: pointer.y - Math.min(grab.offsetY, height),
  width,
  height,
});

export function approach(current: Size, target: Size, elapsed: number, timeConstant: number): Size {
  const remaining = Math.exp(-Math.max(elapsed, 0) / timeConstant);
  return {
    width: target.width + (current.width - target.width) * remaining,
    height: target.height + (current.height - target.height) * remaining,
  };
}
