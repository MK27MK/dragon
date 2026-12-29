# Dragon

![A silver dragon roars on a rock, wings spread, with the React atom glowing blue in its chest](.github/dragon.webp)

A tiling engine for React workspaces. Drag, resize and split the tiles, stack them as tabs, and save the layout as a JSON document.

![A pointer drops a tile on another as a tab, reorders the tabs, drags one out, resizes a gap, splits a corner and undoes it all, then drags a tile in live reflow mode](demo/dragon.gif)

| Gesture | Result |
| --- | --- |
| Drag a tile by its header | The other tiles fill the space it left, and a highlight shows where it will land. Escape puts everything back. |
| Drop a tile on the middle or the tab bar of another | Makes it a tab of that tile. |
| Drag a tab | Reorders it in its bar, moves it to another tile, or gives it a tile of its own. The free end of the bar drags the whole tile. |
| Drag the gap between two tiles | Resizes both sides. A double click gives every split equal shares. |
| Drag a corner inwards | Splits the tile. With Alt, resizes it along that corner. |

## Demo

```bash
git clone https://github.com/MK27MK/dragon && cd dragon
```

```bash
pnpm install && pnpm demo
```

The source is in [demo/](demo/main.tsx): it saves the layout, adds, closes and splits tiles, undoes every gesture, and switches between the two drag modes.

## Installation

```bash
pnpm add github:MK27MK/dragon
```

Dragon needs React 18 or later and ships TypeScript source. Vite compiles it as it is; Next.js needs `transpilePackages: ["@mk27mk/dragon"]` in its config.

## Usage

```tsx
import { DragonReact, startTileDrag, type DragonPanelProps } from "@mk27mk/dragon";
import "@mk27mk/dragon/dragon.css";

function Header({ api, containerApi }: DragonPanelProps) {
  return <header onPointerDown={(event) => startTileDrag(containerApi, api, event.nativeEvent)}>{api.title}</header>;
}

const Notes = () => <textarea aria-label="Notes" />;

export function Workspace() {
  return (
    <div style={{ height: "100vh" }}>
      <DragonReact
        components={{ Notes }}
        defaultTabComponent={Header}
        onReady={({ api }) => {
          api.addPanel({ id: "left", component: "Notes", title: "Left" });
          api.addPanel({
            id: "right",
            component: "Notes",
            title: "Right",
            position: { referencePanel: "left", direction: "right" },
          });
        }}
      />
    </div>
  );
}
```

- **Saved layouts**: `api.toJSON()` returns the layout with the params of every widget, and `api.fromJSON(layout)` opens it. `api.onDidLayoutChange` tells you when to save. The document has the format of version 5 of [dockview](https://dockview.dev), a docking layout library.
- **Widget params**: `api.updateParameters(params)` saves a widget's state in the layout. It renders nothing: a widget that shows its params listens to `api.onDidParametersChange`, as `Tasks` does in `demo/widgets.tsx`.
- **Layout changes from code**: `api.addPanel`, `api.removePanel`, `api.movePanel` and `api.maximize`. Wrap a call in `animateLayout(api, () => …)` to make the tiles glide.
- **Undo, trash and drop preview**: pass a `host` to `DragonReact`. Its `recordStep` receives the layout as it was before each gesture, and `restoreLayout(api, layout)` brings it back.
- **Drag modes**: `dragMode` in the `host` returns the behavior of other tiles while you drag one.
  - `"standard"`, the default: they fill the space the tile left, a highlight shows where it will land, and they make room when you drop it. The saved layout changes only on the drop.
  - `"live-reflow"`: they make room as you drag. The highlight shows when the host's `showsDropPreview` returns `true`.
- **Tabs**: off by default. Set `hasTabs: true` in the `host` to turn them on, with the gestures above.
  - `defaultTabComponent` draws each tab, as it draws the header of a tile with one widget.
  - From code, the `within` direction makes a tab: `api.addPanel({ …, position: { referencePanel: "left", direction: "within" } })`. `panel.api.setActive()` brings a tab forward.
  - With a tab focused, the arrow keys, Home and End switch tabs, and Delete closes the tab.
  - A widget behind another tab stays mounted and keeps its state. `isVisible` on its `api` is false meanwhile.
  - With tabs off, the tabs of a saved layout open as separate tiles.
- **Corner splits**: pass `onCornerSplit` and call `startCornerDrag` in it. Without it, corners only resize.

## Look

`dragon.css` follows the `color-scheme` of the page. Set these variables on `:root` to change it:

`--dragon-radius`, `--dragon-background`, `--dragon-foreground`, `--dragon-muted`, `--dragon-border`, `--dragon-active-border`, `--dragon-accent`, `--dragon-highlight`, `--dragon-lifted-border`, `--dragon-lifted-shadow`, `--dragon-slot-border`, `--dragon-slot-background`

## Host tests

`@mk27mk/dragon/testing` runs the real engine over a fake DOM in Vitest: `setup(ids, host)` opens a row of tiles and returns the functions that drag them. Vitest needs `server.deps.inline: ["@mk27mk/dragon"]` in its `test` config.

## Development

```bash
pnpm test && pnpm typecheck
```
