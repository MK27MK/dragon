// Every tile drag owns the same window listeners.
// A single lock keeps one gesture's drop/Escape cleanup from racing another.
let active = false;
const endListeners = new Set<() => void>();

export const layoutGestureState = {
  get active(): boolean {
    return active;
  },
  set active(next: boolean) {
    if (active === next) return;
    active = next;
    if (!next) [...endListeners].forEach((listener) => listener());
  },
  /** Calls `listener` whenever a gesture ends; the function returned stops it. */
  onEnd(listener: () => void): () => void {
    endListeners.add(listener);
    return () => endListeners.delete(listener);
  },
};

/**
 * Covers the page with one transparent sheet while a gesture holds the pointer: the
 * sheet takes every pointer event, so the widgets swept over neither answer it nor
 * redraw their crosshair, and it shows the gesture's cursor everywhere. One element,
 * because a rule toggled on every element restyles the whole workspace in WebKit.
 * Returns the function that lifts the sheet.
 */
export function shieldPage(cursor: string): () => void {
  const shield = document.createElement("div");
  shield.className = "dragon-shield";
  shield.style.cursor = cursor;
  document.body.append(shield);
  return () => shield.remove();
}
