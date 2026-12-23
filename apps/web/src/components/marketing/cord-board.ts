import { drawBraidedCord, drawCordShadow, type Point } from "../../lib/rope";
import {
  freeSocketsFor,
  placeOf,
  UNTOUCHED_BOARD,
  type AgentChoices,
  type BoardAction,
} from "./agent-picks";
import {
  BOARD_AGENTS,
  socketInReach,
  type BoardAgent,
  type BoardAgentId,
  type CordPlace,
  type Socket,
} from "./agents";
import { listenForDrag, type Drag } from "./cord-drag";
import {
  aimCord,
  carryCord,
  finishCord,
  hungCord,
  isCordAtRest,
  keepInside,
  releaseCord,
  speedPerTick,
  TICK_MS,
  tickCord,
  type DrawnArea,
  type LiveCord,
} from "./cord-motion";
import { drawPlug } from "./cord-plug";

const TICKS_PER_FRAME_LIMIT = 4;
const FIRST_PLUG_TICKS = 24;
const NEXT_PLUG_TICKS = 42;
const PIXEL_RATIO_LIMIT = 2;
const MOUSE_REACH = 56;
const TOUCH_REACH = 76;

export const SIDE_BLEED = 56;

interface Hold {
  readonly drag: Drag;
  readonly aim: Socket | null | undefined;
}

interface BoardParts {
  readonly element: HTMLElement;
  readonly panel: HTMLElement;
  readonly pen: CanvasRenderingContext2D;
  readonly handles: ReadonlyMap<BoardAgentId, HTMLElement>;
  readonly act: (action: BoardAction) => void;
}

export interface CordBoard {
  readonly follow: (choices: AgentChoices) => void;
  readonly start: (isFinishedOnScreen: boolean) => void;
  readonly stop: () => void;
}

function firstCords(
  choices: AgentChoices,
  area: DrawnArea,
): readonly LiveCord[] {
  let waitTicks = FIRST_PLUG_TICKS;
  return BOARD_AGENTS.map((agent) => {
    const loose = hungCord(agent, "loose", area);
    const place = placeOf(choices, agent);
    if (place === "loose") return loose;
    const cord = aimCord(loose, place, area, waitTicks);
    waitTicks += NEXT_PLUG_TICKS;
    return cord;
  });
}

function hungCords(
  choices: AgentChoices,
  area: DrawnArea,
): readonly LiveCord[] {
  return BOARD_AGENTS.map((agent) =>
    hungCord(agent, placeOf(choices, agent), area),
  );
}

function readArea({ element, panel }: BoardParts): DrawnArea {
  const { top } = element.getBoundingClientRect();
  return {
    width: element.clientWidth,
    height: element.clientHeight,
    cordWidth: Number.parseFloat(
      getComputedStyle(element).getPropertyValue("--cord"),
    ),
    floor: panel.getBoundingClientRect().bottom - top,
  };
}

function fitCanvas(
  pen: CanvasRenderingContext2D,
  { width, floor }: DrawnArea,
): void {
  const ratio = Math.min(PIXEL_RATIO_LIMIT, window.devicePixelRatio);
  pen.canvas.width = Math.round((width + SIDE_BLEED * 2) * ratio);
  pen.canvas.height = Math.round(floor * ratio);
  pen.canvas.style.height = `${floor}px`;
  pen.setTransform(ratio, 0, 0, ratio, SIDE_BLEED * ratio, 0);
}

function paintCords(
  { pen, handles }: BoardParts,
  cords: readonly LiveCord[],
  { cordWidth }: DrawnArea,
): void {
  pen.save();
  pen.resetTransform();
  pen.clearRect(0, 0, pen.canvas.width, pen.canvas.height);
  pen.restore();
  for (const { agent, rope } of cords) {
    const style = { color: agent.cord, width: cordWidth };
    drawCordShadow(pen, rope, style);
    drawBraidedCord(pen, rope, style);
  }
  for (const { agent, lead, plug, rope } of cords) {
    drawPlug(pen, rope, { color: agent.cord, width: cordWidth }, lead);
    const handle = handles.get(agent.id);
    if (handle)
      handle.style.transform = `translate(${plug.x}px, ${plug.y}px) translate(-50%, -50%)`;
  }
}

export function createCordBoard(parts: BoardParts): CordBoard {
  const { element, panel, pen, handles, act } = parts;
  const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");
  const holds = new Map<BoardAgentId, Hold>();
  let { choices } = UNTOUCHED_BOARD;
  let area = readArea(parts);
  let cords: readonly LiveCord[] = [];
  let isOnScreen = true;
  let frame = 0;
  let lastTime = 0;
  let owedMs = 0;

  const handAt = ({ at }: Drag): Point => {
    const { left, top } = element.getBoundingClientRect();
    return keepInside({ x: at.x - left, y: at.y - top }, area);
  };
  const aimAt = (agent: BoardAgent, hand: Point, { isTouch }: Drag) =>
    socketInReach(
      freeSocketsFor(choices, agent),
      hand,
      isTouch ? TOUCH_REACH : MOUSE_REACH,
      area,
    );
  const carry = (cord: LiveCord): LiveCord => {
    const { agent } = cord;
    const hold = holds.get(agent.id);
    if (hold === undefined) return cord;
    const { drag } = hold;
    const hand = handAt(drag);
    const aim = aimAt(agent, hand, drag);
    if (drag.isPulled && aim !== hold.aim) {
      holds.set(agent.id, { drag, aim });
      act({ kind: "pull", agent, aim });
    }
    return carryCord(cord, hand);
  };
  const rehang = ({ agent }: LiveCord): LiveCord => {
    const hung = hungCord(agent, placeOf(choices, agent), area);
    return holds.has(agent.id) ? finishCord(carry(hung)) : hung;
  };
  const move = (now: number) => {
    owedMs += Math.max(0, now - lastTime);
    lastTime = now;
    const owedTicks = Math.floor(owedMs / TICK_MS);
    owedMs -= owedTicks * TICK_MS;
    const ticks = Math.min(owedTicks, TICKS_PER_FRAME_LIMIT);
    cords = cords.map(carry);
    if (stillness.matches) cords = cords.map(finishCord);
    else
      for (let tick = 0; tick < ticks; tick += 1)
        cords = cords.map((cord) => tickCord(cord, area));
    paintCords(parts, cords, area);
    frame = cords.every(isCordAtRest) ? 0 : requestAnimationFrame(move);
  };
  const pause = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const run = () => {
    if (frame !== 0 || !isOnScreen) return;
    lastTime = performance.now();
    frame = requestAnimationFrame(move);
  };
  const wake = () => {
    if (!cords.every(isCordAtRest)) run();
  };
  const show = (next: readonly LiveCord[], isFinished = stillness.matches) => {
    cords = isFinished ? next.map(finishCord) : next;
    paintCords(parts, cords, area);
    wake();
  };

  const hold = (agent: BoardAgent, drag: Drag) => {
    const held = holds.get(agent.id);
    if (held === undefined)
      cords = [
        ...cords.filter((cord) => cord.agent.id !== agent.id),
        ...cords.filter((cord) => cord.agent.id === agent.id),
      ];
    holds.set(agent.id, { drag, aim: held?.aim });
    run();
  };
  const release = (agent: BoardAgent, drag: Drag) => {
    const hand = handAt(drag);
    const place: CordPlace = drag.isPulled
      ? (aimAt(agent, hand, drag) ?? "loose")
      : placeOf(choices, agent);
    holds.delete(agent.id);
    show(
      cords.map((cord) =>
        cord.agent.id === agent.id
          ? releaseCord(
              carryCord(cord, hand),
              place,
              area,
              speedPerTick(drag.speedPerMs),
            )
          : cord,
      ),
    );
    if (drag.isPulled) act({ kind: "place", agent, place });
  };
  const listeners = BOARD_AGENTS.flatMap((agent) => {
    const handle = handles.get(agent.id);
    if (handle === undefined) return [];
    return [
      listenForDrag(handle, {
        onHold: (drag) => hold(agent, drag),
        onRelease: (drag) => release(agent, drag),
        onPress: () => act({ kind: "press", agent }),
      }),
    ];
  });

  const resize = new ResizeObserver(() => {
    const last = area;
    area = readArea(parts);
    const isSameBoard =
      area.width === last.width && area.height === last.height;
    if (isSameBoard && area.floor === last.floor) return;
    fitCanvas(pen, area);
    if (isSameBoard) paintCords(parts, cords, area);
    else show(cords.map(rehang));
  });
  const visibility = new IntersectionObserver((entries) => {
    isOnScreen = entries.at(-1)?.isIntersecting ?? isOnScreen;
    if (isOnScreen) wake();
    else pause();
  });

  return {
    follow: (next) => {
      choices = next;
      show(cords.map((cord) => aimCord(cord, placeOf(next, cord.agent), area)));
    },
    start: (isFinishedOnScreen) => {
      area = readArea(parts);
      fitCanvas(pen, area);
      if (isFinishedOnScreen) show(hungCords(choices, area), true);
      else show(firstCords(choices, area), false);
      resize.observe(element);
      resize.observe(panel);
      visibility.observe(element);
    },
    stop: () => {
      pause();
      for (const stopListening of listeners) stopListening();
      resize.disconnect();
      visibility.disconnect();
    },
  };
}
