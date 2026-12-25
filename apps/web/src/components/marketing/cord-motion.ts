import {
  createRope,
  isAtRest,
  moveRope,
  settleRope,
  stepRope,
  type Point,
  type Rope,
} from "../../lib/rope";
import {
  cordLength,
  cordRoute,
  hangCord,
  type BoardAgent,
  type BoardArea,
  type CordPlace,
  type CordRoute,
} from "./agents";

export const TICK_MS = 1000 / 60;

const STILL: Point = { x: 0, y: 0 };
const ARRIVAL_DISTANCE = 0.05;
const MISS_KEPT = 0.7;
const MISS_LIMIT = 0.1;
const LEAD_KEPT = 0.7;
const LEAD_LIMIT = 0.01;
const DROP_SPEED_KEPT = 0.3;
const SPEED_LIMIT = 34;
const SAG_PER_TICK = 3;
const REEL_PER_TICK = 8;
const HANG_SHARE = 0.5;
const SPARE_LIMIT = 1;

interface Spring {
  readonly pull: number;
  readonly kept: number;
}

const SNAP: Spring = { pull: 0.055, kept: 0.6 };
const MAGNET_REACH = 64;
const MAGNET_PULL = 0.2;
const SWAY: Spring = { pull: 0.014, kept: 0.9 };
const REEL: Spring = { pull: 0.02, kept: 0.85 };

export interface DrawnArea extends BoardArea {
  readonly floor: number;
}

interface MovingEnd {
  readonly at: Point;
  readonly speed: Point;
}

export interface LiveCord {
  readonly agent: BoardAgent;
  readonly place: CordPlace;
  readonly route: CordRoute;
  readonly plug: Point;
  readonly speed: Point;
  readonly miss: Point | null;
  readonly lead: number;
  readonly waitTicks: number;
  readonly rope: Rope;
}

function plus(first: Point, second: Point): Point {
  return { x: first.x + second.x, y: first.y + second.y };
}

function minus(first: Point, second: Point): Point {
  return { x: first.x - second.x, y: first.y - second.y };
}

function times({ x, y }: Point, share: number): Point {
  return { x: x * share, y: y * share };
}

function sizeOf({ x, y }: Point): number {
  return Math.hypot(x, y);
}

function springTo(
  { at, speed }: MovingEnd,
  goal: Point,
  across: Spring,
  down: Spring,
): MovingEnd {
  const next = {
    x: (speed.x + (goal.x - at.x) * across.pull) * across.kept,
    y: (speed.y + (goal.y - at.y) * down.pull) * down.kept,
  };
  const moved = plus(at, next);
  return sizeOf(minus(goal, moved)) + sizeOf(next) < ARRIVAL_DISTANCE
    ? { at: goal, speed: STILL }
    : { at: moved, speed: next };
}

function snapTo(end: MovingEnd, goal: Point): MovingEnd {
  const near = Math.max(0, 1 - sizeOf(minus(goal, end.at)) / MAGNET_REACH);
  const magnet = { ...SNAP, pull: SNAP.pull + MAGNET_PULL * near * near };
  return springTo(end, goal, magnet, magnet);
}

export function swingTo(end: MovingEnd, goal: Point): MovingEnd {
  return springTo(end, goal, SWAY, REEL);
}

export function speedPerTick(speedPerMs: Point): Point {
  return times(speedPerMs, TICK_MS);
}

export function limitSpeed(speed: Point): Point {
  return times(speed, Math.min(1, SPEED_LIMIT / (sizeOf(speed) || 1)));
}

export function limit(value: number, least: number, most: number): number {
  return Math.min(most, Math.max(least, value));
}

export function keepInside(
  { x, y }: Point,
  { width, cordWidth, floor }: DrawnArea,
): Point {
  const side = cordWidth * 1.2;
  return {
    x: limit(x, side, width - side),
    y: limit(y, cordWidth * 4.3, floor - cordWidth * 2.4),
  };
}

function bounceInside(end: MovingEnd, area: DrawnArea): MovingEnd {
  const at = keepInside(end.at, area);
  const hasLeftAcross = at.x !== end.at.x;
  const hasLeftDown = at.y !== end.at.y;
  if (!hasLeftAcross && !hasLeftDown) return end;
  return {
    at,
    speed: {
      x: hasLeftAcross ? 0 : end.speed.x,
      y: hasLeftDown ? 0 : end.speed.y,
    },
  };
}

export function hungCord(
  agent: BoardAgent,
  place: CordPlace,
  area: BoardArea,
): LiveCord {
  const route = cordRoute(agent, place, area);
  return {
    agent,
    place,
    route,
    plug: route.end,
    speed: STILL,
    miss: null,
    lead: 0,
    waitTicks: 0,
    rope: hangCord(route),
  };
}

export function releaseCord(
  cord: LiveCord,
  place: CordPlace,
  area: BoardArea,
  speed: Point,
): LiveCord {
  return {
    ...cord,
    place,
    route: cordRoute(cord.agent, place, area),
    miss: null,
    speed:
      place === "loose" ? limitSpeed(speed) : times(speed, DROP_SPEED_KEPT),
  };
}

export function aimCord(
  cord: LiveCord,
  place: CordPlace,
  area: BoardArea,
  waitTicks = 0,
): LiveCord {
  if (cord.place === place) return cord;
  if (cord.miss !== null) return { ...cord, place };
  return { ...releaseCord(cord, place, area, cord.speed), waitTicks };
}

function pullRope({ rope, route }: LiveCord, plug: Point): Rope {
  const sag = rope.length - sizeOf(minus(rope.end, rope.start));
  const reach = sizeOf(minus(plug, route.start));
  const longest = reach + sag + SAG_PER_TICK;
  const shortest = rope.length - REEL_PER_TICK;
  const length = limit(cordLength(route, plug), shortest, longest);
  return moveRope(rope, plug, length);
}

export function carryCord(cord: LiveCord, hand: Point): LiveCord {
  const miss = cord.miss ?? minus(cord.plug, hand);
  const plug = miss === STILL ? hand : plus(hand, miss);
  return {
    ...cord,
    route: { ...cord.route, end: hand },
    plug,
    miss,
    waitTicks: 0,
    rope: pullRope(cord, plug),
  };
}

function easeLead(lead: number, goal: 0 | 1): number {
  const next = goal + (lead - goal) * LEAD_KEPT;
  return Math.abs(next - goal) < LEAD_LIMIT ? goal : next;
}

type PlugMotion = Pick<LiveCord, "plug" | "speed" | "miss" | "lead">;

function heldPlug({ route, lead }: LiveCord, miss: Point): PlugMotion {
  const left = times(miss, MISS_KEPT);
  const isOnHand = sizeOf(left) < MISS_LIMIT;
  return {
    plug: isOnHand ? route.end : plus(route.end, left),
    speed: STILL,
    miss: isOnHand ? STILL : left,
    lead: easeLead(lead, 1),
  };
}

function hangingPlace({ rope, route }: LiveCord): Point {
  const { end } = route;
  const spare = rope.length - cordLength(route, end);
  return spare > SPARE_LIMIT
    ? { x: end.x, y: end.y + spare * HANG_SHARE }
    : end;
}

function freePlug(cord: LiveCord, area: DrawnArea): PlugMotion {
  const from = { at: cord.plug, speed: cord.speed };
  const { at, speed } =
    cord.place === "loose"
      ? bounceInside(swingTo(from, hangingPlace(cord)), area)
      : snapTo(from, cord.route.end);
  return { plug: at, speed, miss: null, lead: easeLead(cord.lead, 0) };
}

export function tickCord(cord: LiveCord, area: DrawnArea): LiveCord {
  if (cord.waitTicks > 0)
    return {
      ...cord,
      waitTicks: cord.waitTicks - 1,
      rope: stepRope(stepRope(cord.rope)),
    };
  const motion =
    cord.miss === null ? freePlug(cord, area) : heldPlug(cord, cord.miss);
  const rope = pullRope(cord, motion.plug);
  return {
    ...cord,
    ...motion,
    rope: isAtRest(rope) ? rope : stepRope(stepRope(rope)),
  };
}

export function isCordAtRest({
  lead,
  miss,
  plug,
  rope,
  route,
  waitTicks,
}: LiveCord): boolean {
  return (
    waitTicks === 0 &&
    plug === route.end &&
    lead === (miss === null ? 0 : 1) &&
    isAtRest(rope)
  );
}

export function finishCord(cord: LiveCord): LiveCord {
  if (isCordAtRest(cord)) return cord;
  const { start, end } = cord.route;
  return {
    ...cord,
    plug: end,
    speed: STILL,
    miss: cord.miss && STILL,
    lead: cord.miss === null ? 0 : 1,
    waitTicks: 0,
    rope: settleRope(createRope(start, end, cordLength(cord.route, end))),
  };
}
