"use client";

import { DragonApi, type DragonHost, type DragonPanel, type DragonPanelApi } from "./api";
import { CORNERS, startCornerDrag, startTileDrag, type Corner } from "./drag";
import { layoutGestureState } from "./layout-gesture-state";
import { animateLayout, whenSettled } from "./motion";
import { equalizeLayout, startSashDrag } from "./sash-drag";
import { METRICS, type Metrics } from "./tree";
import { type ComponentType, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

/** What a widget and its header are handed. */
export type DragonPanelProps<P = Record<string, unknown>> = {
  api: DragonPanelApi;
  containerApi: DragonApi;
  params: P;
};

export type DragonReadyEvent = { api: DragonApi };

/** The look the workspace gives Dragon; only the gap means anything to the layout. */
export type DragonTheme = { className?: string; gap?: number };

export type DragonReactProps = {
  theme?: DragonTheme;
  onReady: (event: DragonReadyEvent) => void;
  /** The widgets by `component` name. An entry named `data` draws the widgets missing from `components`. */
  components: Record<string, ComponentType<DragonPanelProps>>;
  /** Draws the header of a widget, which is its tab in a tile with several. */
  defaultTabComponent?: ComponentType<DragonPanelProps>;
  /** Makes a widget for a corner split; without it a corner only resizes. */
  onCornerSplit?: (api: DragonApi, panelId: string, event: PointerEvent, corner: Corner) => void;
  /** The app's history and trash, which the gestures hand their steps to; none without it. */
  host?: DragonHost;
};

/** Draws the component again when the tiles, their tabs or titles, or the active widget change. */
function useRevision(api: DragonApi): void {
  const subscribe = useCallback(
    (listener: () => void) => {
      const subscriptions = [api.onDidRender(listener), api.onDidActivePanelChange(listener), api.onDidMaximizedGroupChange(listener)];
      return () => subscriptions.forEach((subscription) => subscription.dispose());
    },
    [api],
  );
  useSyncExternalStore(subscribe, () => api.revision, () => 0);
}

/**
 * The workspace's tiles. React draws one tile per widget and nothing else:
 * every rect is written to the DOM by the engine (`DragonApi.apply`), so a
 * drag, a resize and a window change cost a tree walk and a style write, never
 * a render. A tile is therefore a stable rectangle — a WebGL viewport can be
 * scissored to it without the canvas ever being remounted.
 */
export function DragonReact({ theme, onReady, components, defaultTabComponent, onCornerSplit, host: dragonHost }: DragonReactProps) {
  const host = useRef<HTMLDivElement>(null);
  const [api] = useState(() => new DragonApi(dragonHost));
  const gap = theme?.gap ?? METRICS.gap;
  const metrics = useMemo<Metrics>(() => ({ ...METRICS, gap }), [gap]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const unmount = api.mount(element, metrics);
    onReady({ api });
    return () => {
      unmount();
      api.dispose();
    };
    // Mounted once: the api outlives every render, as the layout does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  useEffect(() => {
    api.setMetrics(metrics);
  }, [api, metrics]);

  useRevision(api);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const sash = target.closest<HTMLElement>(".dragon-sash");
    if (sash?.parentElement === host.current) startSashDrag(api, Number(sash.dataset.sash), event.nativeEvent);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const sash = (event.target as HTMLElement).closest<HTMLElement>(".dragon-sash");
    if (sash?.parentElement === host.current) equalizeLayout(api);
  };

  const activeId = api.activePanel?.id;
  return (
    <div
      ref={host}
      className={`dragon ${theme?.className ?? ""}`.trim()}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}
    >
      {api.panels.map((panel) => (
        <Tile
          key={`${panel.id}:${panel.mountKey}`}
          api={api}
          panel={panel}
          title={panel.title}
          params={panel.params}
          isActive={panel.id === activeId}
          isTabPanel={api.tabsOf(panel.id).length > 1}
          Content={components[panel.component] ?? components.data}
          Header={defaultTabComponent}
          onCornerSplit={onCornerSplit}
        />
      ))}
    </div>
  );
}

type TileProps = {
  api: DragonApi;
  panel: DragonPanel;
  /** Read by the widget as it renders: a tile draws again when they change, and only then. */
  title: string | undefined;
  params: Record<string, unknown>;
  isActive: boolean;
  /** Whether the tile has other tabs. */
  isTabPanel: boolean;
  Content: ComponentType<DragonPanelProps> | undefined;
  Header: ComponentType<DragonPanelProps> | undefined;
  onCornerSplit: DragonReactProps["onCornerSplit"];
};

/**
 * Whether a tile may draw its widget. A widget opened in the middle of a
 * gesture (a tile made under the pointer, a corner split) draws once the
 * gesture has ended and every tile has landed: a heavy first render would
 * otherwise stall the frames of the gesture that opened it.
 */
function useLanded(): boolean {
  const [isLanded, setLanded] = useState(() => !layoutGestureState.active);
  useEffect(() => {
    if (isLanded) return;
    let stopWaiting = () => {};
    const land = () => {
      stopWaiting = whenSettled(() => setLanded(true));
    };
    if (!layoutGestureState.active) {
      land();
      return () => stopWaiting();
    }
    const stopListening = layoutGestureState.onEnd(() => {
      stopListening();
      // The glides a drop starts begin right after the gesture's lock is released.
      queueMicrotask(land);
    });
    return () => {
      stopListening();
      stopWaiting();
    };
  }, [isLanded]);
  return isLanded;
}

type MountProps = DragonPanelProps & { Component: ComponentType<DragonPanelProps>; title: string | undefined };

/** Memoized: a widget and its header draw again when their params or title change, not when their tile becomes active. */
const Mount = memo(function Mount({ Component, api, containerApi, params }: MountProps) {
  return <Component api={api} containerApi={containerApi} params={params} />;
});

const tabId = (panel: DragonPanel, tab: DragonPanel) => `dragon-tab-${panel.mountKey}-${tab.mountKey}`;
const bodyId = (panel: DragonPanel) => `dragon-body-${panel.mountKey}`;

/**
 * The headers of a tile's widgets, side by side as its tabs; a lone header is the tile's own.
 *
 * Every widget of the tile draws this bar with its own tab selected, so a change of tab shows the
 * bar of another tile element and renders none.
 * shortcut: a tile with n tabs mounts n × n headers; share one bar per tile if tiles come to hold dozens.
 */
function TabBar({ api, panel, Header }: { api: DragonApi; panel: DragonPanel; Header: ComponentType<DragonPanelProps> | undefined }) {
  useRevision(api);
  const tabs = api.tabsOf(panel.id).flatMap((id) => api.getPanel(id) ?? []);
  const isTabList = tabs.length > 1;

  const show = (tab: DragonPanel) => {
    api.setActivePanel(tab.id);
    // The bar of the widget now in front is another element, which takes the focus over.
    tab.element.querySelector<HTMLElement>('.dragon-tab[aria-selected="true"]')?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Keys pressed in a control of a header are its own.
    if (event.target !== event.currentTarget) return;
    const index = tabs.indexOf(panel);
    const next = {
      ArrowLeft: tabs.at(index - 1),
      ArrowRight: tabs[(index + 1) % tabs.length],
      Home: tabs[0],
      End: tabs.at(-1),
      Delete: tabs[index + 1] ?? tabs[index - 1],
    }[event.key];
    if (!next) return;
    event.preventDefault();
    if (event.key === "Delete") {
      const layoutBefore = api.toJSON();
      animateLayout(api, () => panel.api.close());
      api.host.recordStep(layoutBefore);
      // The last widget of the tile has no tab to focus.
      if (tabs.length === 2) return next.focus();
    }
    show(next);
  };

  return (
    <div
      className="dragon-header"
      role={isTabList ? "tablist" : undefined}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) startTileDrag(api, panel.api, event.nativeEvent, { isWholeTile: true });
      }}
    >
      {tabs.map((tab) => (
        <div
          key={tab.mountKey}
          className="dragon-tab"
          {...(isTabList && {
            role: "tab",
            id: tabId(panel, tab),
            tabIndex: tab === panel ? 0 : -1,
            "aria-label": tab.title ?? tab.id,
            "aria-selected": tab === panel,
            "aria-controls": bodyId(tab),
            "aria-keyshortcuts": "Delete",
            onKeyDown,
            onPointerDown: (event: React.PointerEvent) => {
              // A press on a button of a tab must reach its click, which a change of tab would take away.
              if (event.button === 0 && !(event.target as Element).closest("button, a, input")) api.setActivePanel(tab.id);
            },
          })}
        >
          {Header ? <Mount Component={Header} api={tab.api} containerApi={api} params={tab.params} title={tab.title} /> : null}
        </div>
      ))}
    </div>
  );
}

/** Memoized: a change of the active widget draws the two tiles it concerns, not every tile. */
const Tile = memo(function Tile({ api, panel, title, params, isActive, isTabPanel, Content, Header, onCornerSplit }: TileProps) {
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      api.attach(panel, element);
    },
    [api, panel],
  );
  const props = { api: panel.api, containerApi: api, params, title };
  const isLanded = useLanded();
  // Touching a widget makes it the active one, as clicking its tile always has.
  const activate = () => api.setActivePanel(panel.id);
  // Every corner splits; Alt on one resizes the tile along that corner's sides.
  const onCorner = (corner: Corner) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.altKey && onCornerSplit) onCornerSplit(api, panel.id, event.nativeEvent, corner);
    else startCornerDrag(api, panel.id, event.nativeEvent, () => null, corner);
  };
  return (
    <div
      ref={attach}
      className="dragon-tile"
      data-dragon-tile={panel.id}
      data-active={isActive ? "" : undefined}
      style={{ position: "absolute" }}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
    >
      {api.host.hasTabs ? (
        <TabBar api={api} panel={panel} Header={Header} />
      ) : (
        <div className="dragon-header">{Header ? <Mount Component={Header} {...props} /> : null}</div>
      )}
      <div
        className="dragon-body"
        tabIndex={-1}
        {...(isTabPanel && { role: "tabpanel", id: bodyId(panel), "aria-labelledby": tabId(panel, panel) })}
      >
        {Content && isLanded ? <Mount Component={Content} {...props} /> : null}
      </div>
      {CORNERS.map((corner) => (
        <div key={corner} className="dragon-corner" data-corner={corner} onPointerDown={onCorner(corner)} aria-hidden />
      ))}
    </div>
  );
});
