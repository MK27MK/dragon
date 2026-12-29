import type { Point } from "./drop-target";

export const DRAG_START_DISTANCE = 4;

export const hasDragStarted = (start: Point, pointer: Point): boolean =>
  Math.hypot(pointer.x - start.x, pointer.y - start.y) >= DRAG_START_DISTANCE;
