import { expect, test } from "bun:test";
import { drawPlug } from "../src/components/marketing/cord-plug";
import {
  createRope,
  drawBraidedCord,
  drawCordShadow,
  drawWovenCord,
  isAtRest,
  moveRope,
  pointAt,
  ropeToSvgPath,
  settleRope,
  shade,
  stepRope,
  type CordCanvas,
  type Point,
  type Rope,
} from "../src/lib/rope";

const START: Point = { x: 160, y: 40 };
const END: Point = { x: 440, y: 300 };
const SIGNAL = { color: "#e8432e", width: 12 } as const;

function measuredLength(rope: Rope): number {
  return rope.nodes.reduce((total, node, index) => {
    const next = rope.nodes[index + 1];
    return next ? total + Math.hypot(next.x - node.x, next.y - node.y) : total;
  }, 0);
}

function lengthError(rope: Rope): number {
  return Math.abs(measuredLength(rope) - rope.length) / rope.length;
}

function endpoints(rope: Rope): readonly Point[] {
  return [pointAt(rope, 0), pointAt(rope, 1)];
}

function recordingCanvas() {
  const strokes: string[] = [];
  const fills: string[] = [];
  const leaks: string[] = [];
  let depth = 0;
  let lowestDepth = 0;
  const ignore = () => {};
  const target: CordCanvas = {
    fillStyle: "",
    globalAlpha: 1,
    lineCap: "butt",
    lineJoin: "miter",
    lineWidth: 1,
    strokeStyle: "",
    beginPath: ignore,
    fill: () => {
      fills.push(String(target.fillStyle));
    },
    fillRect: () => {
      fills.push(String(target.fillStyle));
    },
    lineTo: ignore,
    moveTo: ignore,
    quadraticCurveTo: ignore,
    restore: () => {
      depth -= 1;
      lowestDepth = Math.min(lowestDepth, depth);
    },
    rotate: () => {
      if (depth === 0) leaks.push("rotate");
    },
    roundRect: ignore,
    save: () => {
      depth += 1;
    },
    setLineDash: () => {
      if (depth === 0) leaks.push("setLineDash");
    },
    stroke: () => {
      strokes.push(String(target.strokeStyle));
    },
    translate: () => {
      if (depth === 0) leaks.push("translate");
    },
  };
  const canvas = new Proxy(target, {
    set(state, property, value) {
      if (depth === 0) leaks.push(String(property));
      return Reflect.set(state, property, value);
    },
  });
  return {
    canvas,
    report: () => ({ depth, fills, leaks, lowestDepth, strokes }),
  };
}

test("[control:marketing-rope-physics] both ends stay on their anchors in each step while one end moves to a jack", () => {
  let end: Point = { x: 180, y: 114 };
  let rope = settleRope(createRope(START, end, 96));
  for (let step = 0; step < 200; step += 1) {
    end = {
      x: end.x + (END.x - end.x) * 0.1,
      y: end.y + (END.y - end.y) * 0.1,
    };
    const length = Math.hypot(end.x - START.x, end.y - START.y) + 104;
    rope = stepRope(moveRope(rope, end, length));
    expect(endpoints(rope)).toEqual([START, end]);
    expect(lengthError(rope)).toBeLessThan(0.02);
  }
});

test.each([
  ["a short loose cord", { x: 0, y: 0 }, { x: 20, y: 74 }, 96],
  ["a loose cord on a phone", { x: 0, y: 0 }, { x: 10, y: 40 }, 52],
  ["a cord in a jack", START, END, 486],
  ["a wide cord", { x: -60, y: 190 }, { x: 1510, y: 900 }, 1930],
  ["a cord with both ends on one point", START, START, 200],
  ["a cord that hangs straight down", START, { x: 160, y: 200 }, 260],
])(
  "%s settles with a length error below 2 percent",
  (_, start, end, length) => {
    const rope = settleRope(createRope(start, end, length));
    expect(isAtRest(rope)).toBe(true);
    expect(lengthError(rope)).toBeLessThan(0.02);
  },
);

test("a rope comes to rest, stays at rest, and wakes when its anchor moves", () => {
  const created = createRope(START, { x: 440, y: 700 }, 1080);
  expect(isAtRest(created)).toBe(false);
  let rope = settleRope(created);
  for (let step = 0; step < 300; step += 1) {
    expect(isAtRest(rope)).toBe(true);
    rope = stepRope(rope);
  }
  const moved = moveRope(rope, { x: 520, y: 700 }, 1160);
  expect(isAtRest(moved)).toBe(false);
  expect(isAtRest(settleRope(moved))).toBe(true);
});

test("a moved rope shows its end at the new anchor at once, and its middle trails behind", () => {
  const rope = settleRope(createRope(START, END, 480));
  const moved = moveRope(rope, { x: 460, y: 280 }, 480);
  const before = pointAt(rope, 0.5);
  const after = pointAt(moved, 0.5);
  expect(endpoints(moved)).toEqual([START, { x: 460, y: 280 }]);
  expect(after.x - before.x).toBeCloseTo(8.5, 9);
  expect(after.y - before.y).toBeCloseTo(-8.5, 9);
});

test.each([
  ["end", 0.009, 0],
  ["length", 0, 0.009],
])(
  "a resting rope follows its %s through many moves that are each too small to wake it",
  (_, endMove, lengthMove) => {
    let rope = settleRope(createRope(START, END, 480));
    for (let move = 1; move <= 2000; move += 1) {
      const end = { x: END.x + move * endMove, y: END.y };
      rope = moveRope(rope, end, 480 + move * lengthMove);
      if (!isAtRest(rope)) rope = stepRope(rope);
      const tip = pointAt(rope, 1);
      expect(Math.hypot(tip.x - end.x, tip.y - end.y)).toBeLessThan(0.01);
    }
    expect(lengthError(rope)).toBeLessThan(0.02);
  },
);

test("equal input gives equal output and leaves the input unchanged", () => {
  const input = createRope(START, END, 480);
  const before = structuredClone(input);
  const output = settleRope(input);
  expect(input).toEqual(before);
  expect(settleRope(before)).toEqual(output);
  expect(ropeToSvgPath(settleRope(before))).toBe(ropeToSvgPath(output));
});

test("the SVG path starts and ends on the anchors", () => {
  const path = ropeToSvgPath(settleRope(createRope(START, END, 480)));
  expect(path).toMatch(/^M160 40Q/);
  expect(path).toMatch(/L440 300$/);
});

test("a rope shorter than the distance between its anchors stays finite", () => {
  const rope = settleRope(createRope(START, END, 100));
  expect(
    rope.nodes.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)),
  ).toBe(true);
  expect(endpoints(rope)).toEqual([START, END]);
  expect(ropeToSvgPath(rope)).not.toContain("NaN");
});

test("a point on a level rope moves from one anchor to the other through the lowest middle", () => {
  const rope = settleRope(createRope({ x: 0, y: 0 }, { x: 300, y: 0 }, 400));
  expect(pointAt(rope, -1)).toEqual({ x: 0, y: 0 });
  expect(pointAt(rope, 2)).toEqual({ x: 300, y: 0 });
  const middle = pointAt(rope, 0.5);
  expect(Math.abs(middle.x - 150)).toBeLessThan(2);
  expect(middle.y).toBeGreaterThan(pointAt(rope, 0.25).y);
  expect(middle.y).toBeGreaterThan(pointAt(rope, 0.75).y);
});

test("a shaded colour moves toward black or white by the given share", () => {
  expect(shade("#e8432e", -0.5)).toBe("rgb(116,34,23)");
  expect(shade("#e8432e", 0)).toBe("rgb(232,67,46)");
  expect(shade("#e8432e", 1)).toBe("rgb(255,255,255)");
});

test.each([
  ["shadow", drawCordShadow, 1, 0],
  ["braided cord", drawBraidedCord, 4, 0],
  ["woven cord", drawWovenCord, 7, 0],
  ["plug", drawPlug, 0, 3],
])(
  "drawing the %s balances save and restore and leaks no canvas state",
  (_, draw, strokeCount, fillCount) => {
    const recorder = recordingCanvas();
    draw(recorder.canvas, settleRope(createRope(START, END, 480)), SIGNAL);
    const { depth, fills, leaks, lowestDepth, strokes } = recorder.report();
    expect({ depth, leaks, lowestDepth }).toEqual({
      depth: 0,
      leaks: [],
      lowestDepth: 0,
    });
    expect(strokes).toHaveLength(strokeCount);
    expect(fills).toHaveLength(fillCount);
  },
);
