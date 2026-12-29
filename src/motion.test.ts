import { expect, test, vi } from "vitest";
import { glide, stopGliding } from "./motion";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
vi.stubGlobal("document", { body: { classList: { add: () => {}, remove: () => {} } } });

/** A tile whose box is `after`, with a body. */
function tile(after: { width: number; height: number }) {
  const listeners: Record<string, (() => void)[]> = {};
  const fire = (type: string) => (listeners[type] ?? []).splice(0).forEach((listener) => listener());
  const animation = {
    id: "",
    startTime: 0,
    currentTime: 0,
    cancel: () => fire("cancel"),
    addEventListener: (type: string, listener: () => void) => { (listeners[type] ??= []).push(listener); },
  };
  const style: Record<string, string> = {};
  const content = { animate: vi.fn(), style };
  const element = {
    animate: vi.fn(() => animation),
    getAnimations: () => [animation],
    querySelector: () => content,
    getBoundingClientRect: () => ({ left: 0, top: 0, ...after }),
  };
  return { element: element as unknown as HTMLElement, content, style, finish: () => fire("finish") };
}

test("a tile gliding to a new size leaves its body to follow the box, never held, scaled or clipped", () => {
  const { element, content, style } = tile({ width: 400, height: 300 });

  glide(element, { left: 100, top: 0, width: 200, height: 165 });

  expect(element.animate).toHaveBeenCalledOnce();
  expect(content.animate).not.toHaveBeenCalled();
  expect(style).toEqual({});
});

test("a tile at the same place and size does not glide", () => {
  const { element } = tile({ width: 400, height: 300 });

  glide(element, { left: 0, top: 0, width: 400, height: 300 });

  expect(element.animate).not.toHaveBeenCalled();
});

test("stopping a glide cancels it", () => {
  const { element } = tile({ width: 400, height: 300 });
  const cancelled = vi.fn();
  glide(element, { left: 0, top: 0, width: 200, height: 100 });
  element.getAnimations()[0].addEventListener("cancel", cancelled);

  stopGliding(element);

  expect(cancelled).toHaveBeenCalledOnce();
});

test("a listener waiting for the tiles to settle runs once the last glide ends", async () => {
  // A module of its own: the glides of the tests above never land.
  vi.resetModules();
  const { glide, whenSettled } = await import("./motion");
  const { element, finish } = tile({ width: 400, height: 300 });
  glide(element, { left: 100, top: 0, width: 400, height: 300 });
  const settled = vi.fn();

  whenSettled(settled);
  expect(settled).not.toHaveBeenCalled();
  finish();

  expect(settled).toHaveBeenCalledOnce();
});
