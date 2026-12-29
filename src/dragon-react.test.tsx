// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { DragonReact, layoutGestureState, type DragonApi } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounts = 0;
function Widget() {
  const [mount] = useState(() => (mounts += 1));
  return <span data-mount={mount} />;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

test("a widget removed and added back with the same id in one tick gets a fresh tile", () => {
  let api: DragonApi | null = null;
  act(() => root.render(<DragonReact onReady={(event) => (api = event.api)} components={{ data: Widget }} />));
  act(() => {
    api!.addPanel({ id: "a", component: "data" });
    api!.addPanel({ id: "b", component: "data" });
  });
  const before = host.querySelector('[data-dragon-tile="a"] [data-mount]')!.getAttribute("data-mount");

  act(() => {
    api!.removePanel({ id: "a" });
    api!.addPanel({ id: "a", component: "data" });
  });

  const tile = host.querySelector<HTMLElement>('[data-dragon-tile="a"]')!;
  expect(api!.getPanel("a")!.element).toBe(tile);
  expect(tile.style.width).not.toBe("");
  expect(tile.querySelector("[data-mount]")!.getAttribute("data-mount")).not.toBe(before);
});

test("a widget opened during a gesture draws once the gesture has ended, so its first render stalls no frame of it", async () => {
  let api: DragonApi | null = null;
  act(() => root.render(<DragonReact onReady={(event) => (api = event.api)} components={{ data: Widget }} />));
  layoutGestureState.active = true;
  act(() => {
    api!.addPanel({ id: "a", component: "data" });
  });
  expect(host.querySelector('[data-dragon-tile="a"]')).not.toBeNull();
  expect(host.querySelector('[data-dragon-tile="a"] [data-mount]')).toBeNull();

  await act(async () => {
    layoutGestureState.active = false;
    await Promise.resolve();
  });

  expect(host.querySelector('[data-dragon-tile="a"] [data-mount]')).not.toBeNull();
});
