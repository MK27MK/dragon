// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DragonReact, layoutGestureState, NO_HOST, type DragonApi, type DragonPanelProps } from "./index";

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

test("the tabs of a tile switch and close from the keyboard, and keep the state of every widget", () => {
  let api: DragonApi | null = null;
  // jsdom has no animations.
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const recordStep = vi.fn();
  const Header = ({ api: widget }: DragonPanelProps) => <b>{widget.title}</b>;
  act(() =>
    root.render(
      <DragonReact
        onReady={(event) => (api = event.api)}
        components={{ data: Widget }}
        defaultTabComponent={Header}
        host={{ ...NO_HOST, recordStep, hasTabs: true }}
      />,
    ),
  );
  act(() => {
    for (const id of ["a", "b", "c"]) api!.addPanel({ id, component: "data", title: `Title ${id}`, position: { direction: "within" } });
  });
  const tile = (id: string) => host.querySelector<HTMLElement>(`[data-dragon-tile="${id}"]`)!;
  const mountOf = (id: string) => tile(id).querySelector("[data-mount]")!.getAttribute("data-mount");
  const shown = () => ["a", "b", "c"].filter((id) => tile(id) && tile(id).style.display !== "none");
  const press = (key: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  const mounts = ["a", "b", "c"].map(mountOf);
  const tabBar = tile("c").querySelector('[role="tablist"]')!;
  expect([...tabBar.children].map((tab) => tab.textContent)).toEqual(["Title a", "Title b", "Title c"]);
  expect(shown()).toEqual(["c"]);

  act(() => tabBar.querySelector<HTMLElement>('[aria-selected="true"]')!.focus());
  press("ArrowRight");
  expect(shown()).toEqual(["a"]);
  expect(document.activeElement!.getAttribute("aria-label")).toBe("Title a");
  press("End");
  expect(shown()).toEqual(["c"]);
  expect(["a", "b", "c"].map(mountOf)).toEqual(mounts);

  // A new title shows in the bar of the widget in front.
  act(() => api!.getPanel("a")!.api.setTitle("Renamed"));
  expect(tile("c").querySelector('[role="tab"]')!.getAttribute("aria-label")).toBe("Renamed");

  press("Delete");
  expect(shown()).toEqual(["b"]);
  expect(document.activeElement!.getAttribute("aria-label")).toBe("Title b");
  expect(recordStep).toHaveBeenCalledTimes(1);
  press("Delete");
  expect(shown()).toEqual(["a"]);
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  expect(tile("a").contains(document.activeElement)).toBe(true);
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
