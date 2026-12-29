import type { DragonPanelProps } from "@mk27mk/dragon";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Drawn at its tile's own size on every frame: the plot never stretches while the tile glides. */
function Wave() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current!;
    const context = canvas.getContext("2d")!;
    const draw = (time: number) => {
      const { clientWidth: width, clientHeight: height } = canvas;
      canvas.width = width * devicePixelRatio;
      canvas.height = height * devicePixelRatio;
      context.scale(devicePixelRatio, devicePixelRatio);
      context.strokeStyle = getComputedStyle(canvas).color;
      context.lineWidth = 1.5;
      for (let line = 0; line < 9; line += 1) {
        context.globalAlpha = 1 - line * 0.1;
        context.beginPath();
        for (let left = 0; left < width + 4; left += 4) {
          const phase = left / 90 + time / 1400 + line * 0.35;
          context.lineTo(left, height / 2 + Math.sin(phase) * Math.cos(phase * 0.6 + line * 0.2) * height * 0.36);
        }
        context.stroke();
      }
    };
    let frame = requestAnimationFrame(function tick(time) {
      draw(time);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas ref={canvasRef} className="wave" />;
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <time className="clock">{now.toLocaleTimeString("en-GB")}</time>;
}

/** Its text lives in the tile's params, so the saved layout brings it back. */
function Notes({ api, params }: DragonPanelProps) {
  return (
    <textarea
      className="notes"
      aria-label="Notes"
      defaultValue={(params.text as string | undefined) ?? "Every tile is a React component.\n\nThis text is saved with the layout."}
      onChange={(event) => api.updateParameters({ text: event.target.value })}
    />
  );
}

const TASKS = ["Drag this tab out of its tile", "Drop a tile on another to make a tab", "Drag a gap to resize", "Drag a corner to split", "Press Escape while dragging"];

/** Dragon renders no tile when its params change, so this one listens for the change. */
function Tasks({ api }: DragonPanelProps) {
  const params = useSyncExternalStore(
    (listener) => api.onDidParametersChange(listener).dispose,
    () => api.params,
  );
  const doneTasks = (params.doneTasks as string[] | undefined) ?? [];
  const toggle = (task: string) =>
    api.updateParameters({ doneTasks: doneTasks.includes(task) ? doneTasks.filter((other) => other !== task) : [...doneTasks, task] });
  return (
    <ul className="tasks">
      {TASKS.map((task) => (
        <li key={task}>
          <label>
            <input type="checkbox" checked={doneTasks.includes(task)} onChange={() => toggle(task)} />
            {task}
          </label>
        </li>
      ))}
    </ul>
  );
}

export const WIDGETS = { Wave, Clock, Notes, Tasks };
export type WidgetName = keyof typeof WIDGETS;
