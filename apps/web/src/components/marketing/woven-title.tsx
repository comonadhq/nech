"use client";

import { useEffect, useRef, type ReactNode } from "react";
import {
  drawCordShadow,
  drawWovenCord,
  pointAt,
  type Point,
  type Rope,
} from "../../lib/rope";
import { boardAgent } from "./app-preview-rooms";
import {
  cordOf,
  fitCanvas,
  hangLoose,
  whenNearScreen,
  type CanvasSize,
  type HungCord,
} from "./cord-art";
import {
  dropTile,
  finishTile,
  holdTile,
  isTileAtRest,
  tickTile,
  tileCord,
  type TileCord,
} from "./cord-band";
import { listenForDrag, type Drag } from "./cord-drag";
import { limit, speedPerTick, TICK_MS } from "./cord-motion";
import { AgentMark } from "./message-row";

const LONGEST_FRAME_MS = 50;
const PUSH_RADIUS = 90;
const PUSH_SHARE = 0.06;
const WIDE_BAND = 1024;
const CONTENT_EDGE = 650;
const TILE_CLEARANCE = 40;
const TILE_LIFT = 10;
const BAND_AGENTS = [
  boardAgent("cursor"),
  boardAgent("claude-code"),
  boardAgent("northwind"),
];

interface WeaveParts {
  readonly band: HTMLElement;
  readonly title: HTMLElement;
  readonly back: HTMLCanvasElement;
  readonly front: HTMLCanvasElement;
  readonly ends: readonly HTMLElement[];
}

interface LetterInk {
  readonly left: number;
  readonly right: number;
  readonly middle: number;
  readonly isOver: boolean;
}

interface Weave {
  readonly size: CanvasSize;
  readonly overBoxes: readonly DOMRect[];
  readonly backPen: CanvasRenderingContext2D;
  readonly frontPen: CanvasRenderingContext2D;
}

export function bandCords(
  { width, height }: CanvasSize,
  titleBottom: number,
): readonly HungCord[] {
  const isWide = width >= WIDE_BAND;
  const cordWidth = isWide ? 34 : 15;
  const cursor = cordOf("cursor", cordWidth);
  const claude = cordOf("claude-code", cordWidth);
  const northwind = cordOf("northwind", cordWidth);
  if (!isWide)
    return [
      hangLoose(
        { x: -30, y: height * 0.08 },
        { x: width * 0.6, y: titleBottom + 72 },
        1.04,
        cursor,
      ),
      hangLoose(
        { x: width * 0.55, y: -30 },
        { x: width * 0.86, y: titleBottom + 112 },
        1.08,
        claude,
      ),
    ];
  return [
    hangLoose(
      { x: -40, y: height * 0.16 },
      {
        x: width * 0.68,
        y: Math.max(height * 0.64, titleBottom + TILE_CLEARANCE),
      },
      1.012,
      cursor,
    ),
    hangLoose(
      { x: width * 0.44, y: -40 },
      { x: width * 0.92, y: height * 0.56 },
      1.42,
      claude,
    ),
    hangLoose(
      { x: width + 40, y: height * 0.1 },
      { x: Math.max(width * 0.53, CONTENT_EDGE), y: height * 0.84 },
      1.1,
      northwind,
    ),
  ];
}

export function overLetters(
  letters: readonly LetterInk[],
): readonly LetterInk[] {
  return letters.flatMap((letter, index) => {
    if (!letter.isOver) return [];
    const before = letters[index - 1];
    const inkBefore =
      before?.middle === letter.middle ? before.right : letter.left;
    return [{ ...letter, left: Math.max(letter.left, inkBefore) }];
  });
}

function readLetters(
  title: HTMLElement,
  origin: DOMRect,
  pen: CanvasRenderingContext2D,
): readonly LetterInk[] {
  const range = document.createRange();
  return [...title.children].flatMap((line, lineIndex) => {
    const text = line.firstChild;
    if (!(text instanceof Text)) return [];
    return [...text.data].flatMap((letter, index) => {
      if (letter === " ") return [];
      range.setStart(text, index);
      range.setEnd(text, index + 1);
      const { left, top, height } = range.getBoundingClientRect();
      const ink = pen.measureText(letter);
      return [
        {
          left: left - origin.left - ink.actualBoundingBoxLeft,
          right: left - origin.left + ink.actualBoundingBoxRight,
          middle: top - origin.top + height / 2,
          isOver: (index + lineIndex) % 2 === 0,
        },
      ];
    });
  });
}

function readOverBoxes(
  title: HTMLElement,
  origin: DOMRect,
  pen: CanvasRenderingContext2D,
): readonly DOMRect[] {
  const { fontFamily, fontSize, fontWeight } = getComputedStyle(title);
  const size = Number.parseFloat(fontSize);
  pen.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  return overLetters(readLetters(title, origin, pen)).map(
    ({ left, right, middle }) =>
      new DOMRect(left, middle - size * 0.4, right - left, size * 0.82),
  );
}

function strumRope(rope: Rope, pointer: Point): Rope {
  let isTouched = false;
  const nodes = rope.nodes.map((node) => {
    const x = node.x - pointer.x;
    const y = node.y - pointer.y;
    const reach = Math.hypot(x, y) || 1;
    if (reach >= PUSH_RADIUS) return node;
    isTouched = true;
    const push = ((PUSH_RADIUS - reach) * PUSH_SHARE) / reach;
    return { ...node, x: node.x + x * push, y: node.y + y * push };
  });
  return isTouched ? { ...rope, nodes, quietSteps: 0 } : rope;
}

function paintWeave(weave: Weave, cords: readonly HungCord[]): void {
  const { size, overBoxes, backPen, frontPen } = weave;
  backPen.clearRect(0, 0, size.width, size.height);
  frontPen.clearRect(0, 0, size.width, size.height);
  frontPen.save();
  frontPen.beginPath();
  for (const box of overBoxes)
    frontPen.rect(box.x, box.y, box.width, box.height);
  frontPen.clip();
  for (const { rope, style } of cords) {
    drawCordShadow(backPen, rope, style);
    drawWovenCord(backPen, rope, style);
    drawWovenCord(frontPen, rope, style);
  }
  frontPen.restore();
}

function hangEnds(
  ends: readonly HTMLElement[],
  cords: readonly HungCord[],
): void {
  ends.forEach((end, index) => {
    const rope = cords[index]?.rope;
    end.style.visibility = rope ? "visible" : "hidden";
    if (rope === undefined) return;
    const tip = pointAt(rope, 1);
    const neck = pointAt(rope, 0.92);
    const lean = Math.atan2(tip.x - neck.x, tip.y - neck.y) * -0.2;
    end.style.transform = `translate(${tip.x}px, ${tip.y - TILE_LIFT}px) translateX(-50%) rotate(${lean}rad)`;
  });
}

function layOutWeave({ band, title, back, front }: WeaveParts): Weave | null {
  const size = { width: band.clientWidth, height: band.clientHeight };
  const backPen = fitCanvas(back, size);
  const frontPen = fitCanvas(front, size);
  if (backPen === null || frontPen === null) return null;
  return {
    size,
    overBoxes: readOverBoxes(title, band.getBoundingClientRect(), frontPen),
    backPen,
    frontPen,
  };
}

interface TileHold {
  readonly drag: Drag;
  readonly offset: Point;
}

export function startWeave(parts: WeaveParts): () => void {
  const { band, title, ends } = parts;
  const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");
  const holds = new Map<number, TileHold>();
  let weave: Weave | null = null;
  let cords: readonly TileCord[] = [];
  let isOnScreen = false;
  let frame = 0;
  let previousMs = 0;
  let owedMs = 0;

  const paint = () => {
    if (weave === null) return;
    paintWeave(weave, cords);
    hangEnds(ends, cords);
  };
  const toBand = ({ x, y }: Point): Point => {
    const { left, top } = band.getBoundingClientRect();
    return { x: x - left, y: y - top };
  };
  const carry = (cord: TileCord, index: number): TileCord => {
    const hold = holds.get(index);
    if (hold === undefined) return cord;
    const { x, y } = toBand(hold.drag.at);
    const tile = ends[index]?.offsetWidth ?? 0;
    return holdTile(cord, {
      x: limit(x + hold.offset.x, tile / 2, band.clientWidth - tile / 2),
      y: limit(
        y + hold.offset.y,
        TILE_LIFT,
        band.clientHeight - tile + TILE_LIFT,
      ),
    });
  };
  const animate = (nowMs: number) => {
    owedMs += Math.min(Math.max(0, nowMs - previousMs), LONGEST_FRAME_MS);
    previousMs = nowMs;
    cords = cords.map(carry);
    if (stillness.matches) cords = cords.map(finishTile);
    for (; owedMs >= TICK_MS; owedMs -= TICK_MS) cords = cords.map(tickTile);
    paint();
    const isMoving = isOnScreen && !cords.every(isTileAtRest);
    frame = isMoving ? requestAnimationFrame(animate) : 0;
  };
  const run = () => {
    if (frame !== 0 || !isOnScreen) return;
    previousMs = performance.now();
    frame = requestAnimationFrame(animate);
  };
  const wake = () => {
    if (!cords.every(isTileAtRest)) run();
  };
  const strum = (event: PointerEvent) => {
    if (stillness.matches) return;
    const pointer = toBand({ x: event.clientX, y: event.clientY });
    cords = cords.map((cord, index) =>
      holds.has(index)
        ? cord
        : { ...cord, rope: strumRope(cord.rope, pointer) },
    );
    wake();
  };
  const hold = (index: number, drag: Drag) => {
    const rope = cords[index]?.rope;
    if (rope === undefined) return;
    const from = toBand(drag.from);
    const offset = holds.get(index)?.offset ?? {
      x: rope.end.x - from.x,
      y: rope.end.y - from.y,
    };
    holds.set(index, { drag, offset });
    run();
  };
  const release = (index: number, drag: Drag) => {
    holds.delete(index);
    cords = cords.map((cord, cordIndex) =>
      cordIndex === index
        ? dropTile(cord, speedPerTick(drag.speedPerMs))
        : cord,
    );
    run();
  };
  const listeners = ends.map((end, index) =>
    listenForDrag(end, {
      onHold: (drag) => hold(index, drag),
      onRelease: (drag) => release(index, drag),
    }),
  );

  const resizing = new ResizeObserver(() => {
    weave = layOutWeave(parts);
    if (weave === null) return;
    const titleBottom = title.offsetTop + title.offsetHeight;
    cords = bandCords(weave.size, titleBottom).map((cord, index) =>
      finishTile(carry(tileCord(cord), index)),
    );
    paint();
  });
  const watching = new IntersectionObserver((entries) => {
    isOnScreen = entries.at(-1)?.isIntersecting === true;
    wake();
  });
  resizing.observe(band);
  watching.observe(band);
  band.addEventListener("pointermove", strum);
  return () => {
    for (const stopListening of listeners) stopListening();
    resizing.disconnect();
    watching.disconnect();
    band.removeEventListener("pointermove", strum);
    cancelAnimationFrame(frame);
  };
}

export function WovenTitle({
  id,
  lines,
  children,
}: {
  readonly id: string;
  readonly lines: readonly string[];
  readonly children: ReactNode;
}) {
  const bandRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const backRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const band = bandRef.current;
    const title = titleRef.current;
    const back = backRef.current;
    const front = frontRef.current;
    if (!band || !title || !back || !front) return;
    const ends = [...band.querySelectorAll<HTMLElement>(".mk-woven-end")];
    let stop = whenNearScreen(band, () => {
      stop = startWeave({ band, title, back, front, ends });
    });
    return () => stop();
  }, []);

  return (
    <div ref={bandRef} className="mk-woven">
      <canvas ref={backRef} aria-hidden="true" className="mk-woven-cords" />
      <h2 ref={titleRef} id={id} className="mk-display-closing mk-woven-title">
        {lines.map((line) => (
          <span key={line}>{line} </span>
        ))}
      </h2>
      <canvas ref={frontRef} aria-hidden="true" className="mk-woven-cords" />
      {BAND_AGENTS.map((agent) => (
        <AgentMark
          key={agent.id}
          agent={agent}
          tone="ink"
          className="marketing mk-woven-end pointer-events-auto cursor-grab touch-none select-none text-3xl data-held:cursor-grabbing lg:text-5xl"
        />
      ))}
      <div className="mk-woven-content">{children}</div>
    </div>
  );
}
