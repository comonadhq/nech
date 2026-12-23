"use client";

import { useEffect, useRef, useState } from "react";
import {
  createRope,
  drawCordShadow,
  drawWovenCord,
  ropeToSvgPath,
  settleRope,
  type CordStyle,
  type Point,
  type Rope,
} from "../../lib/rope";
import type { BoardAgentId } from "./agents";
import { boardAgent } from "./app-preview-rooms";

export interface HungCord {
  readonly rope: Rope;
  readonly style: CordStyle;
}

export interface CanvasSize {
  readonly width: number;
  readonly height: number;
}

const FALLBACK_SIZE: CanvasSize = { width: 1344, height: 660 };
const MAX_PIXEL_DENSITY = 2;

export function cordOf(id: BoardAgentId, width: number): CordStyle {
  return { color: boardAgent(id).cord, width };
}

export function hangLoose(
  start: Point,
  end: Point,
  stretch: number,
  style: CordStyle,
): HungCord {
  const span = Math.hypot(end.x - start.x, end.y - start.y);
  return { rope: createRope(start, end, span * stretch), style };
}

export function settleCord({ rope, style }: HungCord): HungCord {
  return { rope: settleRope(rope), style };
}

export function fitCanvas(
  canvas: HTMLCanvasElement,
  { width, height }: CanvasSize,
): CanvasRenderingContext2D | null {
  const density = Math.min(MAX_PIXEL_DENSITY, window.devicePixelRatio);
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const pen = canvas.getContext("2d");
  pen?.setTransform(density, 0, 0, density, 0, 0);
  return pen;
}

export async function pageIsReady(): Promise<void> {
  if (document.readyState !== "complete")
    await new Promise<void>((resolve) => {
      window.addEventListener("load", () => resolve(), { once: true });
    });
  await document.fonts.ready;
}

export function whenNearScreen(
  element: Element,
  start: () => void,
): () => void {
  let isWaiting = true;
  const observer = new IntersectionObserver(
    (entries) => {
      if (!isWaiting || !entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      start();
    },
    { rootMargin: "50% 0px" },
  );
  void pageIsReady().then(() => {
    if (isWaiting) observer.observe(element);
  });
  return () => {
    isWaiting = false;
    observer.disconnect();
  };
}

function artCords({ width, height }: CanvasSize): readonly HungCord[] {
  const cordWidth = Math.max(46, width * 0.066);
  const left = -60;
  const right = width * 1.05;
  return [
    hangLoose(
      { x: left, y: height * 0.2 },
      { x: right, y: height * 0.95 },
      1.12,
      cordOf("codex", cordWidth),
    ),
    hangLoose(
      { x: left, y: height * 0.78 },
      { x: right, y: -40 },
      1.1,
      cordOf("cursor", cordWidth),
    ),
    hangLoose(
      { x: width * 0.1, y: -80 },
      { x: width * 0.9, y: height + 90 },
      1.08,
      cordOf("northwind", cordWidth),
    ),
    hangLoose(
      { x: left, y: height * 0.52 },
      { x: right, y: height * 0.42 },
      1.16,
      cordOf("claude-code", cordWidth),
    ),
  ];
}

function paintArt(canvas: HTMLCanvasElement): boolean {
  const size = { width: canvas.clientWidth, height: canvas.clientHeight };
  const pen = fitCanvas(canvas, size);
  if (pen === null) return false;
  for (const { rope, style } of artCords(size).map(settleCord)) {
    drawCordShadow(pen, rope, style);
    drawWovenCord(pen, rope, style);
  }
  return true;
}

function PlainCords() {
  return (
    <svg
      viewBox={`0 0 ${FALLBACK_SIZE.width} ${FALLBACK_SIZE.height}`}
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      className="absolute inset-0 size-full"
    >
      {artCords(FALLBACK_SIZE).map(({ rope, style }) => (
        <path
          key={style.color}
          d={ropeToSvgPath(rope)}
          stroke={style.color}
          strokeWidth={style.width}
        />
      ))}
    </svg>
  );
}

export function CordArt() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isPainted, setIsPainted] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const resizing = new ResizeObserver(() => setIsPainted(paintArt(canvas)));
    const stopWaiting = whenNearScreen(canvas, () => resizing.observe(canvas));
    return () => {
      stopWaiting();
      resizing.disconnect();
    };
  }, []);

  return (
    <div aria-hidden="true" className="absolute inset-0">
      {isPainted ? null : <PlainCords />}
      <canvas ref={canvasRef} className="absolute inset-0 size-full" />
    </div>
  );
}
