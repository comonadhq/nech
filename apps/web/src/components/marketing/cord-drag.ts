import type { Point } from "../../lib/rope";

const MOUSE_SLOP = 3;
const TOUCH_SLOP = 8;
const PRESS_LIMIT_MS = 500;
const SPEED_MEMORY_MS = 40;
const STILL: Point = { x: 0, y: 0 };

export interface Drag {
  readonly pointerId: number;
  readonly isTouch: boolean;
  readonly startedAtMs: number;
  readonly movedAtMs: number;
  readonly from: Point;
  readonly at: Point;
  readonly speedPerMs: Point;
  readonly isPulled: boolean;
}

interface DragUser {
  readonly onPull: (drag: Drag) => void;
  readonly onDrop: (drag: Drag) => void;
  readonly onPress?: () => void;
}

function startDrag(event: PointerEvent): Drag {
  const from = { x: event.clientX, y: event.clientY };
  return {
    pointerId: event.pointerId,
    isTouch: event.pointerType === "touch",
    startedAtMs: event.timeStamp,
    movedAtMs: event.timeStamp,
    from,
    at: from,
    speedPerMs: STILL,
    isPulled: false,
  };
}

function moveDrag(drag: Drag, event: PointerEvent): Drag {
  const at = { x: event.clientX, y: event.clientY };
  const slop = drag.isTouch ? TOUCH_SLOP : MOUSE_SLOP;
  const isPulled =
    drag.isPulled || Math.hypot(at.x - drag.from.x, at.y - drag.from.y) > slop;
  const elapsedMs = Math.max(1, event.timeStamp - drag.movedAtMs);
  const kept = Math.exp(-elapsedMs / SPEED_MEMORY_MS);
  const blend = (speed: number, stride: number) =>
    speed * kept + (stride / elapsedMs) * (1 - kept);
  return {
    ...drag,
    movedAtMs: event.timeStamp,
    at,
    speedPerMs: {
      x: blend(drag.speedPerMs.x, at.x - drag.at.x),
      y: blend(drag.speedPerMs.y, at.y - drag.at.y),
    },
    isPulled,
  };
}

export function listenForDrag(
  handle: HTMLElement,
  { onPull, onDrop, onPress }: DragUser,
): () => void {
  let drag: Drag | null = null;
  let hold = new AbortController();
  const life = new AbortController();

  const letGo = () => {
    const last = drag;
    drag = null;
    hold.abort();
    delete handle.dataset.held;
    if (last !== null && handle.hasPointerCapture(last.pointerId))
      handle.releasePointerCapture(last.pointerId);
    return last;
  };
  const drop = (speedPerMs = STILL) => {
    const last = letGo();
    if (last?.isPulled) onDrop({ ...last, speedPerMs });
  };
  const pull = () => {
    if (drag?.isPulled) onPull(drag);
  };
  const isOwn = (event: PointerEvent) => event.pointerId === drag?.pointerId;
  const cancel = (event: PointerEvent) => {
    if (isOwn(event)) drop();
  };
  const move = (event: PointerEvent) => {
    if (drag === null || !isOwn(event)) return;
    drag = moveDrag(drag, event);
    pull();
  };
  const finish = (event: PointerEvent) => {
    if (drag === null || !isOwn(event)) return;
    drag = moveDrag(drag, event);
    const isPress =
      !drag.isPulled && event.timeStamp - drag.startedAtMs < PRESS_LIMIT_MS;
    drop(drag.speedPerMs);
    if (isPress) onPress?.();
  };
  const take = (event: PointerEvent) => {
    if (drag !== null || event.button !== 0) return;
    drag = startDrag(event);
    handle.dataset.held = "";
    handle.setPointerCapture(event.pointerId);
    hold = new AbortController();
    const { signal } = hold;
    window.addEventListener("scroll", pull, { signal, passive: true });
    window.addEventListener(
      "keydown",
      ({ key }) => {
        if (key === "Escape") drop();
      },
      { signal },
    );
  };

  const { signal } = life;
  handle.addEventListener("pointerdown", take, { signal });
  handle.addEventListener("pointermove", move, { signal });
  handle.addEventListener("pointerup", finish, { signal });
  handle.addEventListener("pointercancel", cancel, { signal });
  handle.addEventListener("lostpointercapture", cancel, { signal });
  return () => {
    life.abort();
    letGo();
  };
}
