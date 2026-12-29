import {
  animateLayout,
  DragonReact,
  NO_HOST,
  restoreLayout,
  startCornerDrag,
  startTileDrag,
  type Corner,
  type DragMode,
  type DragonApi,
  type DragonPanelProps,
  type SerializedLayout,
} from "@mk27mk/dragon";
import "@mk27mk/dragon/dragon.css";
import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./demo.css";
import { WIDGETS, type WidgetName } from "./widgets";

const STORAGE_KEY = "dragon-demo.layout";
const MODE_KEY = "dragon-demo.mode";
const MODES: readonly { value: DragMode; label: string; description: string }[] = [
  { value: "standard", label: "Standard", description: "Other tiles fill the space at once, and make room when you drop" },
  { value: "live-reflow", label: "Live reflow", description: "Other tiles make room as you drag" },
];
const NAMES = Object.keys(WIDGETS) as WidgetName[];

function addWidget(api: DragonApi, position?: { referencePanel: string; direction: "left" | "right" | "above" | "below" }) {
  let tileNumber = api.panels.length + 1;
  while (api.getPanel(`tile-${tileNumber}`)) tileNumber += 1;
  const component = NAMES[tileNumber % NAMES.length];
  return api.addPanel({ id: `tile-${tileNumber}`, component, title: component, position });
}

function openDefaultLayout(api: DragonApi) {
  api.clear();
  api.addPanel({ id: "wave", component: "Wave", title: "Wave" });
  api.addPanel({ id: "clock", component: "Clock", title: "Clock", position: { referencePanel: "wave", direction: "right" } });
  api.addPanel({ id: "notes", component: "Notes", title: "Notes", position: { referencePanel: "clock", direction: "below" } });
  api.addPanel({ id: "tasks", component: "Tasks", title: "Tasks", position: { referencePanel: "notes", direction: "within" } });
}

function openSavedLayout(api: DragonApi) {
  try {
    api.fromJSON(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? ""));
  } catch {
    openDefaultLayout(api);
  }
}

function Header({ api, containerApi }: DragonPanelProps) {
  const close = () => {
    containerApi.host.recordStep(containerApi.toJSON());
    animateLayout(containerApi, () => api.close());
  };
  return (
    <header
      className="header"
      onPointerDown={(event) => {
        if (!(event.target as Element).closest("button")) startTileDrag(containerApi, api, event.nativeEvent);
      }}
    >
      <span>{api.title}</span>
      <button type="button" aria-label={`Close ${api.title}`} onClick={close}>
        ×
      </button>
    </header>
  );
}

const DIRECTION_BY_EDGE = { left: "left", right: "right", top: "above", bottom: "below" } as const;

function splitAtCorner(api: DragonApi, panelId: string, event: PointerEvent, corner: Corner) {
  startCornerDrag(
    api,
    panelId,
    event,
    (edge) => addWidget(api, { referencePanel: panelId, direction: DIRECTION_BY_EDGE[edge] }).id,
    corner,
  );
}

function App() {
  const [api, setApi] = useState<DragonApi>();
  const [steps, setSteps] = useState<SerializedLayout[]>([]);
  const record = (before: SerializedLayout) => setSteps((earlierSteps) => [...earlierSteps, before]);
  const [mode, setMode] = useState<DragMode>(() => (localStorage.getItem(MODE_KEY) === "live-reflow" ? "live-reflow" : "standard"));
  const modeRef = useRef(mode);
  // Dragon reads its host once, as it mounts, and calls `dragMode` as each drag starts.
  const [host] = useState(() => ({
    ...NO_HOST,
    recordStep: record,
    showsDropPreview: () => true,
    dragMode: () => modeRef.current,
    hasTabs: true,
  }));
  const chooseMode = (next: DragMode) => {
    modeRef.current = next;
    localStorage.setItem(MODE_KEY, next);
    setMode(next);
  };

  const change = (apply: (api: DragonApi) => void) => {
    if (!api) return;
    record(api.toJSON());
    animateLayout(api, () => apply(api));
  };
  const undo = () => {
    const lastStep = steps.at(-1);
    if (!api || !lastStep) return;
    restoreLayout(api, lastStep);
    setSteps(steps.slice(0, -1));
  };

  return (
    <>
      <nav className="toolbar">
        <strong>Dragon</strong>
        <span className="hint">Drag a header to move a tile, or onto another tile to make a tab.</span>
        <fieldset className="modes">
          <legend>Drag mode</legend>
          {MODES.map(({ value, label, description }) => (
            <label key={value} title={description}>
              <input type="radio" name="mode" checked={mode === value} onChange={() => chooseMode(value)} />
              {label}
            </label>
          ))}
        </fieldset>
        <button type="button" onClick={() => change((dragon) => addWidget(dragon))}>
          Add tile
        </button>
        <button type="button" onClick={undo} disabled={steps.length === 0}>
          Undo
        </button>
        <button type="button" onClick={() => change(openDefaultLayout)}>
          Reset
        </button>
      </nav>
      <main className="workspace">
        <DragonReact
          components={WIDGETS}
          defaultTabComponent={Header}
          host={host}
          theme={{ gap: 8 }}
          onCornerSplit={splitAtCorner}
          onReady={({ api: dragon }) => {
            if (dragon.panels.length === 0) openSavedLayout(dragon);
            dragon.onDidLayoutChange(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(dragon.toJSON())));
            setApi(dragon);
          }}
        />
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
