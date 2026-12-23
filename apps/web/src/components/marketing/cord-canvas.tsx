"use client";

import { cn } from "@nech/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  drawBraidedCord,
  drawCordShadow,
  drawPlug,
  isAtRest,
  moveRope,
  settleRope,
  stepRope,
  type Point,
  type Rope,
} from "../../lib/rope";
import {
  isPluggedIn,
  UNTOUCHED_BOARD,
  useAgentPicks,
  type AgentChoices,
} from "./agent-picks";
import {
  BOARD_AGENTS,
  cordLength,
  cordRoute,
  hangCord,
  type BoardAgent,
  type BoardArea,
  type CordRoute,
} from "./agents";

const TICK_MS = 1000 / 60;
const TICKS_PER_FRAME_LIMIT = 4;
const FIRST_PLUG_TICKS = 24;
const NEXT_PLUG_TICKS = 42;
const PULL = 0.085;
const SPEED_KEPT = 0.72;
const ARRIVAL_DISTANCE = 0.05;
const PIXEL_RATIO_LIMIT = 2;
const BLEED = { side: 24, bottom: 120 } as const;
const STILL: Point = { x: 0, y: 0 };

const REVEAL_WITHOUT_CANVAS =
  "motion-safe:[@media(scripting:enabled)]:transition-opacity motion-safe:[@media(scripting:enabled)]:delay-[3s] motion-safe:[@media(scripting:enabled)]:starting:opacity-0";

export interface LiveCord {
  readonly agent: BoardAgent;
  readonly isPlugged: boolean;
  readonly route: CordRoute;
  readonly plug: Point;
  readonly speed: Point;
  readonly waitTicks: number;
  readonly rope: Rope;
}

function hungCord(
  agent: BoardAgent,
  isPlugged: boolean,
  area: BoardArea,
): LiveCord {
  const route = cordRoute(agent, isPlugged, area);
  return {
    agent,
    isPlugged,
    route,
    plug: route.end,
    speed: STILL,
    waitTicks: 0,
    rope: hangCord(route),
  };
}

export function looseCord(agent: BoardAgent, area: BoardArea): LiveCord {
  return hungCord(agent, false, area);
}

export function plugCord(
  cord: LiveCord,
  isPlugged: boolean,
  area: BoardArea,
  waitTicks = 0,
): LiveCord {
  if (cord.isPlugged === isPlugged) return cord;
  const route = cordRoute(cord.agent, isPlugged, area);
  return { ...cord, isPlugged, route, waitTicks };
}

export function finishCord(cord: LiveCord): LiveCord {
  if (isCordAtRest(cord)) return cord;
  return {
    ...cord,
    plug: cord.route.end,
    speed: STILL,
    waitTicks: 0,
    rope: settleRope(hangCord(cord.route)),
  };
}

function pullPlug({ plug, speed, route }: LiveCord): {
  readonly plug: Point;
  readonly speed: Point;
} {
  const pulled = {
    x: (speed.x + (route.end.x - plug.x) * PULL) * SPEED_KEPT,
    y: (speed.y + (route.end.y - plug.y) * PULL) * SPEED_KEPT,
  };
  const moved = { x: plug.x + pulled.x, y: plug.y + pulled.y };
  const left =
    Math.hypot(route.end.x - moved.x, route.end.y - moved.y) +
    Math.hypot(pulled.x, pulled.y);
  return left < ARRIVAL_DISTANCE
    ? { plug: route.end, speed: STILL }
    : { plug: moved, speed: pulled };
}

export function tickCord(cord: LiveCord): LiveCord {
  if (cord.waitTicks > 0)
    return {
      ...cord,
      waitTicks: cord.waitTicks - 1,
      rope: stepRope(stepRope(cord.rope)),
    };
  const { plug, speed } = pullPlug(cord);
  const rope = moveRope(cord.rope, plug, cordLength(cord.route, plug));
  return {
    ...cord,
    plug,
    speed,
    rope: isAtRest(rope) ? rope : stepRope(stepRope(rope)),
  };
}

export function isCordAtRest({
  waitTicks,
  plug,
  route,
  rope,
}: LiveCord): boolean {
  return waitTicks === 0 && plug === route.end && isAtRest(rope);
}

function firstCords(
  choices: AgentChoices,
  area: BoardArea,
): readonly LiveCord[] {
  let waitTicks = FIRST_PLUG_TICKS;
  return BOARD_AGENTS.map((agent) => {
    const loose = looseCord(agent, area);
    if (!isPluggedIn(choices, agent)) return loose;
    const cord = plugCord(loose, true, area, waitTicks);
    waitTicks += NEXT_PLUG_TICKS;
    return cord;
  });
}

function hungCords(
  choices: AgentChoices,
  area: BoardArea,
): readonly LiveCord[] {
  return BOARD_AGENTS.map((agent) =>
    hungCord(agent, isPluggedIn(choices, agent), area),
  );
}

function readArea(element: HTMLElement): BoardArea {
  return {
    width: element.clientWidth,
    height: element.clientHeight,
    cordWidth: Number.parseFloat(
      getComputedStyle(element).getPropertyValue("--cord"),
    ),
  };
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function paintCords(
  pen: CanvasRenderingContext2D,
  cords: readonly LiveCord[],
  { cordWidth }: BoardArea,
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
  for (const { agent, rope } of cords)
    drawPlug(pen, rope, { color: agent.cord, width: cordWidth });
}

function fitCanvas(
  pen: CanvasRenderingContext2D,
  { width, height }: BoardArea,
): void {
  const ratio = Math.min(PIXEL_RATIO_LIMIT, window.devicePixelRatio);
  pen.canvas.width = Math.round((width + BLEED.side * 2) * ratio);
  pen.canvas.height = Math.round((height + BLEED.bottom) * ratio);
  pen.setTransform(ratio, 0, 0, ratio, BLEED.side * ratio, 0);
}

interface CordBoard {
  readonly aim: (choices: AgentChoices) => void;
  readonly start: (isFinishedOnScreen: boolean) => void;
  readonly stop: () => void;
}

function createCordBoard(
  element: HTMLElement,
  pen: CanvasRenderingContext2D,
): CordBoard {
  let choices = UNTOUCHED_BOARD;
  let area = readArea(element);
  let cords: readonly LiveCord[] = [];
  let isOnScreen = true;
  let frame = 0;
  let lastTime = 0;
  let owedMs = 0;

  const move = (now: number) => {
    owedMs += Math.max(0, now - lastTime);
    lastTime = now;
    const owedTicks = Math.floor(owedMs / TICK_MS);
    owedMs -= owedTicks * TICK_MS;
    const ticks = Math.min(owedTicks, TICKS_PER_FRAME_LIMIT);
    for (let tick = 0; tick < ticks; tick += 1) cords = cords.map(tickCord);
    paintCords(pen, cords, area);
    frame = cords.every(isCordAtRest) ? 0 : requestAnimationFrame(move);
  };
  const pause = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const wake = () => {
    if (frame !== 0 || !isOnScreen || cords.every(isCordAtRest)) return;
    lastTime = performance.now();
    frame = requestAnimationFrame(move);
  };
  const show = (next: readonly LiveCord[], isFinished: boolean) => {
    cords = isFinished ? next.map(finishCord) : next;
    paintCords(pen, cords, area);
    wake();
  };
  const resize = new ResizeObserver(() => {
    const next = readArea(element);
    if (next.width === area.width && next.height === area.height) return;
    area = next;
    fitCanvas(pen, area);
    show(hungCords(choices, area), prefersReducedMotion());
  });
  const visibility = new IntersectionObserver((entries) => {
    isOnScreen = entries.at(-1)?.isIntersecting ?? isOnScreen;
    if (isOnScreen) wake();
    else pause();
  });

  return {
    aim: (next) => {
      choices = next;
      show(
        cords.map((cord) =>
          plugCord(cord, isPluggedIn(choices, cord.agent), area),
        ),
        prefersReducedMotion(),
      );
    },
    start: (isFinishedOnScreen) => {
      area = readArea(element);
      fitCanvas(pen, area);
      if (isFinishedOnScreen) show(hungCords(choices, area), true);
      else show(firstCords(choices, area), false);
      resize.observe(element);
      visibility.observe(element);
    },
    stop: () => {
      pause();
      resize.disconnect();
      visibility.disconnect();
    },
  };
}

async function pageIsReady(): Promise<void> {
  if (document.readyState !== "complete")
    await new Promise<void>((resolve) => {
      window.addEventListener("load", () => resolve(), { once: true });
    });
  await document.fonts.ready;
}

export function CordCanvas({ children }: { readonly children: ReactNode }) {
  const { choices } = useAgentPicks();
  const [isLive, setIsLive] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boardRef = useRef<CordBoard | null>(null);

  useEffect(() => {
    const finished = finishedRef.current;
    const pen = canvasRef.current?.getContext("2d");
    if (areaRef.current === null || finished === null || !pen) return;
    const board = createCordBoard(areaRef.current, pen);
    let isMounted = true;
    boardRef.current = board;
    void pageIsReady().then(() => {
      if (!isMounted) return;
      board.start(getComputedStyle(finished).opacity !== "0");
      setIsLive(true);
    });
    return () => {
      isMounted = false;
      boardRef.current = null;
      board.stop();
    };
  }, []);

  useEffect(() => {
    boardRef.current?.aim(choices);
  }, [choices]);

  return (
    <div
      ref={areaRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-[calc(-0.375rem-var(--tile-foot))] bottom-[calc(var(--rail)/-2)]"
    >
      <div
        ref={finishedRef}
        className={cn("size-full", REVEAL_WITHOUT_CANVAS, isLive && "hidden")}
      >
        {children}
      </div>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0"
        style={{
          left: -BLEED.side,
          width: `calc(100% + ${BLEED.side * 2}px)`,
          height: `calc(100% + ${BLEED.bottom}px)`,
        }}
      />
    </div>
  );
}
