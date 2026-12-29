import { inflate, zoneAt, type DropZone, type Point, type Rect } from "./drop-target";

/**
 * A diagnostic overlay of a tile drag's drop zones, off unless
 * `localStorage["dragon.zones"]` is "1": each zone outlined with its
 * placement, the zone the aim is in filled, the zone holding the current move
 * dashed with its margin, and the pointer and hand as dots.
 */
const STORAGE_KEY = "dragon.zones";
const OVERLAY_CLASS = "dragon-zones";

export function showsZones(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export type ZoneState = {
  pointer: Point;
  hand: Point;
  committed: DropZone | null;
  holdMargin: number;
  /** How far the aim is through the dwell of a new drop, 0 to 1. */
  pendingFor: number;
};

const labelOf = ({ placement }: DropZone) =>
  !placement
    ? "slot"
    : "tabIndex" in placement
      ? `${placement.tileId} tab ${placement.tabIndex}`
      : `${placement.tileId ?? "workspace"} ${placement.edge}${placement.level ? ` ·${placement.level}` : ""}`;

function place(element: HTMLElement, rect: Rect, origin: Rect): void {
  // Root zones reach far past the workspace: drawn up to its edge and a band beyond.
  const left = Math.max(rect.left, origin.left - 40);
  const top = Math.max(rect.top, origin.top - 40);
  const right = Math.min(rect.left + rect.width, origin.left + origin.width + 40);
  const bottom = Math.min(rect.top + rect.height, origin.top + origin.height + 40);
  element.style.left = `${left - origin.left}px`;
  element.style.top = `${top - origin.top}px`;
  element.style.width = `${Math.max(0, right - left)}px`;
  element.style.height = `${Math.max(0, bottom - top)}px`;
}

let drawn: { zones: readonly DropZone[]; committed: DropZone | null } | null = null;

export function drawZones(host: HTMLElement, origin: Rect, zones: readonly DropZone[], state: ZoneState): void {
  let overlay = host.querySelector<HTMLElement>(`:scope > .${OVERLAY_CLASS}`);
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = OVERLAY_CLASS;
    host.append(overlay);
    drawn = null;
  }
  if (drawn?.zones !== zones || drawn.committed !== state.committed) {
    overlay.replaceChildren(
      ...zones.map((zone) => {
        const element = document.createElement("div");
        element.className = "dragon-zone";
        element.dataset.aim = zone.aim;
        element.textContent = labelOf(zone);
        place(element, zone.rect, origin);
        return element;
      }),
      ...(state.committed ? [state.committed] : []).map((zone) => {
        const element = document.createElement("div");
        element.className = "dragon-zone-hold";
        place(element, inflate(zone.rect, state.holdMargin), origin);
        return element;
      }),
      ...["pointer", "hand"].map((name) => {
        const element = document.createElement("div");
        element.className = "dragon-zone-point";
        element.dataset.point = name;
        return element;
      }),
    );
    drawn = { zones, committed: state.committed };
  }
  const elements = [...overlay.querySelectorAll<HTMLElement>(":scope > .dragon-zone")];
  const aimed = zoneAt(zones, state.pointer, state.hand);
  zones.forEach((zone, index) => {
    const isActive = zone === aimed;
    elements[index]?.toggleAttribute("data-active", isActive);
    if (isActive) elements[index]?.style.setProperty("--dwell", String(state.pendingFor));
  });
  for (const [name, point] of [["pointer", state.pointer], ["hand", state.hand]] as const) {
    const dot = overlay.querySelector<HTMLElement>(`:scope > [data-point="${name}"]`);
    if (dot) dot.style.transform = `translate(${point.x - origin.left}px, ${point.y - origin.top}px)`;
  }
}

export function clearZones(host: HTMLElement): void {
  host.querySelector(`:scope > .${OVERLAY_CLASS}`)?.remove();
  drawn = null;
}
