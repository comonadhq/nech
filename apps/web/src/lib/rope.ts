const SEGMENTS = 24;
const GRAVITY = 0.5;
const VELOCITY_KEPT = 0.975;
const CARRIED_SHARE = 0.85;
const KINK_SHARE = 0.25;
const SOLVER_PASSES = 24;
const OVER_RELAXATION = 1.6;
const REST_MOTION = 0.01;
const REST_STEPS = 30;
const SETTLE_STEP_LIMIT = 2000;
const SEPARATION = 1e-6;

export const MAX_PIXEL_DENSITY = 2;

export interface Point {
  readonly x: number;
  readonly y: number;
}

interface RopeNode extends Point {
  readonly previousX: number;
  readonly previousY: number;
}

export interface Rope {
  readonly start: Point;
  readonly end: Point;
  readonly length: number;
  readonly nodes: readonly RopeNode[];
  readonly quietSteps: number;
}

type HexColor = `#${string}`;

export interface CordStyle {
  readonly color: HexColor;
  readonly width: number;
}

type CurvePen = Pick<
  CanvasRenderingContext2D,
  "lineTo" | "moveTo" | "quadraticCurveTo"
>;

export type CordCanvas = CurvePen &
  Pick<
    CanvasRenderingContext2D,
    | "beginPath"
    | "fill"
    | "fillRect"
    | "fillStyle"
    | "globalAlpha"
    | "lineCap"
    | "lineJoin"
    | "lineWidth"
    | "restore"
    | "rotate"
    | "roundRect"
    | "save"
    | "setLineDash"
    | "stroke"
    | "strokeStyle"
    | "translate"
  >;

interface MovingNode {
  x: number;
  y: number;
  readonly previousX: number;
  readonly previousY: number;
  readonly mobility: 0 | 1;
}

interface CordLayer {
  readonly color: string;
  readonly width: number;
  readonly offset?: Point;
  readonly dash?: number[];
  readonly alpha?: number;
}

function distance(from: Point, to: Point): number {
  const x = to.x - from.x;
  const y = to.y - from.y;
  return Math.sqrt(x * x + y * y);
}

function between(from: Point, to: Point, share: number): Point {
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
  };
}

export function createRope(start: Point, end: Point, length: number): Rope {
  const span = distance(start, end);
  const sag = Math.sqrt(Math.max(0, length * length - span * span)) / 2;
  const nodes = Array.from({ length: SEGMENTS + 1 }, (_, index) => {
    const share = index / SEGMENTS;
    const { x, y: level } = between(start, end, share);
    const y = level + 4 * sag * share * (1 - share);
    return { x, y, previousX: x, previousY: y };
  });
  return { start, end, length, nodes, quietSteps: 0 };
}

export function moveRope(rope: Rope, end: Point, length: number): Rope {
  const change =
    distance(pointAt(rope, 1), end) + Math.abs(length - rope.length);
  if (change < REST_MOTION) return { ...rope, end };
  const nodes = rope.nodes.map((node, index) => {
    if (index === SEGMENTS) return { ...node, x: end.x, y: end.y };
    const share = (index / SEGMENTS) * CARRIED_SHARE;
    const x = (end.x - rope.end.x) * share;
    const y = (end.y - rope.end.y) * share;
    return {
      x: node.x + x,
      y: node.y + y,
      previousX: node.previousX + x,
      previousY: node.previousY + y,
    };
  });
  return { ...rope, end, length, nodes, quietSteps: 0 };
}

function heldNode(node: RopeNode, anchor: Point): MovingNode {
  return {
    x: anchor.x,
    y: anchor.y,
    previousX: node.x,
    previousY: node.y,
    mobility: 0,
  };
}

function fallingNode(node: RopeNode): MovingNode {
  return {
    x: node.x + (node.x - node.previousX) * VELOCITY_KEPT,
    y: node.y + (node.y - node.previousY) * VELOCITY_KEPT + GRAVITY,
    previousX: node.x,
    previousY: node.y,
    mobility: 1,
  };
}

function bendAt(before: Point, node: Point, after: Point): Point {
  const middle = between(before, after, 0.5);
  return { x: middle.x - node.x, y: middle.y - node.y };
}

function smoothKinks(nodes: readonly MovingNode[]): void {
  const bends = nodes.map((node, index) => {
    const before = nodes[index - 1];
    const after = nodes[index + 1];
    return before && after ? bendAt(before, node, after) : undefined;
  });
  nodes.forEach((node, index) => {
    const bend = bends[index];
    if (!bend) return;
    const kink = bendAt(
      bends[index - 1] ?? bend,
      bend,
      bends[index + 1] ?? bend,
    );
    node.x -= kink.x * KINK_SHARE;
    node.y -= kink.y * KINK_SHARE;
  });
}

function correctSpacing(from: MovingNode, to: MovingNode, spacing: number) {
  const x = to.x - from.x || SEPARATION;
  const y = to.y - from.y;
  const current = Math.sqrt(x * x + y * y);
  const share =
    (OVER_RELAXATION * (current - spacing)) /
    (current * (from.mobility + to.mobility));
  from.x += x * share * from.mobility;
  from.y += y * share * from.mobility;
  to.x -= x * share * to.mobility;
  to.y -= y * share * to.mobility;
}

export function stepRope(rope: Rope): Rope {
  const nodes = rope.nodes.map((node, index) => {
    if (index === 0) return heldNode(node, rope.start);
    if (index === SEGMENTS) return heldNode(node, rope.end);
    return fallingNode(node);
  });
  smoothKinks(nodes);
  for (let pass = 0; pass < SOLVER_PASSES; pass += 1) {
    let from: MovingNode | undefined;
    for (const to of nodes) {
      if (from) correctSpacing(from, to, rope.length / SEGMENTS);
      from = to;
    }
  }
  const isQuiet = nodes.every(
    ({ x, y, previousX, previousY }) =>
      Math.abs(x - previousX) + Math.abs(y - previousY) < REST_MOTION,
  );
  const staysQuiet = isQuiet || isAtRest(rope);
  return { ...rope, nodes, quietSteps: staysQuiet ? rope.quietSteps + 1 : 0 };
}

export function isAtRest(rope: Rope): boolean {
  return rope.quietSteps >= REST_STEPS;
}

export function settleRope(rope: Rope): Rope {
  let settled = rope;
  for (let step = 0; step < SETTLE_STEP_LIMIT; step += 1) {
    if (isAtRest(settled)) return settled;
    settled = stepRope(settled);
  }
  return settled;
}

export function pointAt(rope: Rope, share: number): Point {
  const position = Math.min(1, Math.max(0, share)) * SEGMENTS;
  const index = Math.min(SEGMENTS - 1, Math.floor(position));
  const from = rope.nodes[index] ?? rope.start;
  const to = rope.nodes[index + 1] ?? rope.end;
  return between(from, to, position - index);
}

function traceCurve(pen: CurvePen, { nodes }: Rope): void {
  nodes.forEach((node, index) => {
    const next = nodes[index + 1];
    if (index === 0) pen.moveTo(node.x, node.y);
    else if (next) {
      const middle = between(node, next, 0.5);
      pen.quadraticCurveTo(node.x, node.y, middle.x, middle.y);
    } else pen.lineTo(node.x, node.y);
  });
}

export function ropeToSvgPath(rope: Rope): string {
  let path = "";
  const write = (command: string, ...values: readonly number[]) => {
    path += command + values.map((value) => Number(value.toFixed(1))).join(" ");
  };
  traceCurve(
    {
      moveTo: (x, y) => write("M", x, y),
      quadraticCurveTo: (controlX, controlY, x, y) =>
        write("Q", controlX, controlY, x, y),
      lineTo: (x, y) => write("L", x, y),
    },
    rope,
  );
  return path;
}

export function shade(color: HexColor, amount: number): string {
  const value = Number.parseInt(color.slice(1), 16);
  const target = amount < 0 ? 0 : 255;
  const channels = [value >> 16, (value >> 8) & 255, value & 255].map(
    (channel) => Math.round(channel + (target - channel) * Math.abs(amount)),
  );
  return `rgb(${channels.join(",")})`;
}

function strokeLayer(canvas: CordCanvas, layer: CordLayer, trace: () => void) {
  canvas.save();
  canvas.translate(layer.offset?.x ?? 0, layer.offset?.y ?? 0);
  canvas.lineCap = layer.dash ? "butt" : "round";
  canvas.lineJoin = "round";
  canvas.setLineDash(layer.dash ?? []);
  canvas.globalAlpha = layer.alpha ?? 1;
  canvas.strokeStyle = layer.color;
  canvas.lineWidth = layer.width;
  canvas.beginPath();
  trace();
  canvas.stroke();
  canvas.restore();
}

function strokeCurve(canvas: CordCanvas, rope: Rope, layer: CordLayer) {
  strokeLayer(canvas, layer, () => traceCurve(canvas, rope));
}

export function drawCordShadow(
  canvas: CordCanvas,
  rope: Rope,
  { width }: CordStyle,
): void {
  strokeCurve(canvas, rope, {
    color: "rgba(8,3,2,.22)",
    width: width * 1.15,
    offset: { x: width * 0.35, y: width * 0.95 },
  });
}

function drawCore(canvas: CordCanvas, rope: Rope, { color, width }: CordStyle) {
  strokeCurve(canvas, rope, { color: shade(color, -0.34), width });
  strokeCurve(canvas, rope, { color, width: width * 0.8 });
}

export function drawBraidedCord(
  canvas: CordCanvas,
  rope: Rope,
  style: CordStyle,
): void {
  const { color, width } = style;
  drawCore(canvas, rope, style);
  strokeCurve(canvas, rope, {
    color: shade(color, -0.2),
    width: width * 0.74,
    dash: [width * 0.2, width * 0.42],
  });
  strokeCurve(canvas, rope, {
    color: shade(color, 0.42),
    width: width * 0.2,
    dash: [width * 0.34, width * 0.28],
    offset: { x: width * -0.1, y: width * -0.16 },
  });
}

export function drawWovenCord(
  canvas: CordCanvas,
  rope: Rope,
  style: CordStyle,
): void {
  const { color, width } = style;
  const count = Math.ceil(rope.length / (width * 0.17));
  const threads = Array.from({ length: count }, (_, index) => {
    const share = (index + 0.5) / count;
    const from = pointAt(rope, share - 0.5 / SEGMENTS);
    const to = pointAt(rope, share + 0.5 / SEGMENTS);
    const reach = distance(from, to) || 1;
    return {
      ...pointAt(rope, share),
      alongX: ((to.x - from.x) / reach) * width,
      alongY: ((to.y - from.y) / reach) * width,
    };
  });
  const weave = (
    amount: number,
    thickness: number,
    lead: number,
    side: number,
  ) =>
    strokeLayer(
      canvas,
      { color: shade(color, amount), width: width * thickness },
      () => {
        for (const { x, y, alongX, alongY } of threads) {
          const tail = lead - 0.26;
          canvas.moveTo(x + alongX * lead, y + alongY * lead);
          canvas.lineTo(
            x + alongX * tail - alongY * side,
            y + alongY * tail + alongX * side,
          );
        }
      },
    );
  drawCore(canvas, rope, style);
  weave(-0.24, 0.045, 0, 0.4);
  weave(-0.13, 0.045, 0, -0.4);
  weave(0.16, 0.05, 0.085, -0.4);
  weave(0.06, 0.04, 0.085, 0.4);
  strokeCurve(canvas, rope, {
    color: shade(color, 0.5),
    width: width * 0.13,
    alpha: 0.34,
    offset: { x: width * -0.08, y: width * -0.17 },
  });
}
