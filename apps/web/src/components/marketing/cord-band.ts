import {
  isAtRest,
  moveRope,
  settleRope,
  stepRope,
  type Point,
  type Rope,
} from "../../lib/rope";
import type { HungCord } from "./cord-art";
import { limitSpeed, swingTo } from "./cord-motion";

const STILL: Point = { x: 0, y: 0 };
const LONGEST_REACH_SHARE = 1.01;

export interface TileCord extends HungCord {
  readonly home: Point;
  readonly restLength: number;
  readonly speed: Point;
  readonly hand: Point | null;
}

export function tileCord({ rope, style }: HungCord): TileCord {
  return {
    rope: settleRope(rope),
    style,
    home: rope.end,
    restLength: rope.length,
    speed: STILL,
    hand: null,
  };
}

function pullTile({ rope, restLength }: TileCord, end: Point): Rope {
  const reach = Math.hypot(end.x - rope.start.x, end.y - rope.start.y);
  return moveRope(rope, end, Math.max(restLength, reach * LONGEST_REACH_SHARE));
}

export function holdTile(cord: TileCord, hand: Point): TileCord {
  return { ...cord, hand, speed: STILL, rope: pullTile(cord, hand) };
}

export function dropTile(cord: TileCord, speed: Point): TileCord {
  return { ...cord, hand: null, speed: limitSpeed(speed) };
}

export function isTileAtRest({ rope, hand, home }: TileCord): boolean {
  return rope.end === (hand ?? home) && isAtRest(rope);
}

export function tickTile(cord: TileCord): TileCord {
  if (isTileAtRest(cord)) return cord;
  const { at, speed } =
    cord.hand === null
      ? swingTo({ at: cord.rope.end, speed: cord.speed }, cord.home)
      : { at: cord.hand, speed: STILL };
  return { ...cord, speed, rope: stepRope(pullTile(cord, at)) };
}

export function finishTile(cord: TileCord): TileCord {
  if (isTileAtRest(cord)) return cord;
  const rope = settleRope(pullTile(cord, cord.hand ?? cord.home));
  return { ...cord, speed: STILL, rope };
}
