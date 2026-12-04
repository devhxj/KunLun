import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useSize } from "ahooks";
import { beginPointerDragSession } from "../../hooks/usePointerDragSession";

/** Resize a trailing board panel within the space available for the two panes. */
export function useBoardPanelResize(active: boolean, minimumWidth = 340) {
  const workspace = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const endDrag = useRef<(() => void) | null>(null);
  const [preferred, setPreferred] = useState<number>();
  const available = useSize(workspace)?.width ?? 0;
  const min = Math.min(available, minimumWidth);
  const max = Math.max(min, Math.floor(available * 0.65));
  const clamp = (width: number) => Math.min(max, Math.max(min, width));
  const width = clamp(preferred ?? Math.min(480, Math.round(available * 0.34)));

  useEffect(() => () => endDrag.current?.(), [active, available]);

  function onPointerDown(
    event: PointerEvent<HTMLElement>,
    markToggleDragged?: () => void,
  ) {
    const pane = panel.current;
    if (event.button !== 0 || !pane || !available || endDrag.current) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.focus({ preventScroll: true });
    const startX = event.clientX;
    const startWidth = pane.getBoundingClientRect().width;
    let next = startWidth;
    let dragging = !markToggleDragged;
    endDrag.current = beginPointerDragSession({
      pointerId: event.pointerId,
      target: handle,
      cursor: "col-resize",
      onMove: (x) => {
        if (!dragging) {
          if (Math.abs(x - startX) < 4) return;
          dragging = true;
          markToggleDragged?.();
        }
        next = clamp(Math.round(startWidth + startX - x));
        pane.style.setProperty("--amoeba-panel-width", `${next}px`);
        if (!markToggleDragged)
          handle.setAttribute("aria-valuenow", String(next));
      },
      onEnd: () => {
        endDrag.current = null;
        if (next !== startWidth) setPreferred(next);
      },
    });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const steps: Record<string, number> = {
      ArrowLeft: width + 24,
      ArrowRight: width - 24,
      Home: min,
      End: max,
    };
    if (!Object.hasOwn(steps, event.key)) return;
    event.preventDefault();
    setPreferred(clamp(steps[event.key]));
  }
  return {
    workspace,
    panel,
    panelStyle: available
      ? ({ "--amoeba-panel-width": `${width}px` } as CSSProperties)
      : undefined,
    separator: {
      role: "separator",
      tabIndex: 0,
      "aria-orientation": "vertical" as const,
      "aria-valuemin": min,
      "aria-valuemax": max,
      "aria-valuenow": width,
      onPointerDown,
      onKeyDown,
    },
  };
}
