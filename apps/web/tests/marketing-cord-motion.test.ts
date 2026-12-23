import { describe, expect, test } from "bun:test";
import {
  BOARD_AGENTS,
  cordLength,
  cordRoute,
  SOCKETS,
  type BoardAgentId,
  type CordPlace,
} from "../src/components/marketing/agents";
import { cordOf, hangLoose } from "../src/components/marketing/cord-art";
import {
  dropTile,
  finishTile,
  holdTile,
  isTileAtRest,
  tickTile,
  tileCord,
  type TileCord,
} from "../src/components/marketing/cord-band";
import {
  carryCord,
  finishCord,
  hungCord,
  isCordAtRest,
  keepInside,
  releaseCord,
  tickCord,
  type DrawnArea,
  type LiveCord,
} from "../src/components/marketing/cord-motion";
import { pointAt, type Point, type Rope } from "../src/lib/rope";

const DESKTOP: DrawnArea = {
  width: 804,
  height: 271,
  cordWidth: 12,
  floor: 391,
};
const PHONE: DrawnArea = { width: 358, height: 175, cordWidth: 7, floor: 292 };
const STILL: Point = { x: 0, y: 0 };
const LONGEST_MOTION_TICKS = 600;

function agentCalled(id: BoardAgentId) {
  const agent = BOARD_AGENTS.find((candidate) => candidate.id === id);
  if (agent === undefined) throw new Error(`no agent on the board: ${id}`);
  return agent;
}

function distanceBetween(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

function carriedCord(
  id: BoardAgentId,
  hands: readonly Point[],
  from: CordPlace = "loose",
): LiveCord {
  return hands.reduce(
    (cord, hand) => tickCord(carryCord(cord, hand), DESKTOP),
    hungCord(agentCalled(id), from, DESKTOP),
  );
}

function pathOf(cord: LiveCord): readonly LiveCord[] {
  const path = [cord];
  let last = cord;
  while (!isCordAtRest(last) && path.length <= LONGEST_MOTION_TICKS) {
    last = tickCord(last, DESKTOP);
    path.push(last);
  }
  return path;
}

function straightPath(from: Point, to: Point, count: number): readonly Point[] {
  return Array.from({ length: count }, (_, index) => ({
    x: from.x + ((to.x - from.x) * (index + 1)) / count,
    y: from.y + ((to.y - from.y) * (index + 1)) / count,
  }));
}

function ripplesIn({ nodes }: Rope): number {
  const turns = nodes.slice(1, -1).flatMap((node, index) => {
    const before = nodes[index];
    const after = nodes[index + 2];
    if (!before || !after) return [];
    const turn =
      Math.atan2(after.y - node.y, after.x - node.x) -
      Math.atan2(node.y - before.y, node.x - before.x);
    return Math.abs(Math.sin(turn)) > 0.15 ? [Math.sign(Math.sin(turn))] : [];
  });
  return turns.filter((turn, index) => index > 0 && turn !== turns[index - 1])
    .length;
}

describe("[control:marketing-cord-motion] the motion of a pulled cord", () => {
  test("a quick pull and the way back bend the cord in smooth curves, not in ripples", () => {
    let cord = finishCord(hungCord(agentCalled("codex"), 2, DESKTOP));
    for (const hand of straightPath(
      { x: 335, y: 271 },
      { x: 700, y: 130 },
      18,
    )) {
      cord = tickCord(carryCord(cord, hand), DESKTOP);
      expect(ripplesIn(cord.rope)).toBeLessThan(4);
    }
    for (const { rope } of pathOf(releaseCord(cord, "loose", DESKTOP, STILL)))
      expect(ripplesIn(rope)).toBeLessThan(4);
  });

  test("the plug starts from its place without a jump, and then stays at the pointer in each frame", () => {
    const rest = hungCord(agentCalled("cursor"), "loose", DESKTOP);
    const grabbedAt = { x: rest.plug.x + 9, y: rest.plug.y + 14 };
    const taken = carryCord(rest, grabbedAt);
    expect(distanceBetween(taken.plug, rest.plug)).toBeLessThan(1e-9);

    let cord = taken;
    for (let tick = 0; tick < 20; tick += 1) cord = tickCord(cord, DESKTOP);
    expect(cord.plug).toEqual(grabbedAt);
    for (const hand of straightPath(grabbedAt, { x: 610, y: 240 }, 12)) {
      cord = carryCord(cord, hand);
      expect(pointAt(cord.rope, 1)).toEqual(hand);
      cord = tickCord(cord, DESKTOP);
      expect(pointAt(cord.rope, 1)).toEqual(hand);
    }
  });

  test("a cord that the visitor holds still comes to rest, so the frame loop stops", () => {
    const held = carriedCord("cursor", [{ x: 420, y: 200 }]);
    const last = pathOf(held).at(-1);
    expect(last && isCordAtRest(last)).toBe(true);
    expect(last?.plug).toEqual({ x: 420, y: 200 });
  });

  test("the rope trails behind a quick pull and hangs straight again later", () => {
    const hands = straightPath({ x: 350, y: 90 }, { x: 650, y: 200 }, 10);
    const pulled = carriedCord("cursor", hands);
    const settled = pathOf(pulled).at(-1) ?? pulled;
    expect(
      distanceBetween(pointAt(pulled.rope, 0.5), pointAt(settled.rope, 0.5)),
    ).toBeGreaterThan(24);
  });

  test("a drop near a socket goes in within half a second, speeds up first and never leaps", () => {
    const hand = { x: 201 + 40, y: 271 - 34 };
    const held = carriedCord("cursor", [
      ...straightPath({ x: 354, y: 72 }, hand, 24),
      ...Array.from({ length: 30 }, () => hand),
    ]);
    const socket = cordRoute(held.agent, 1, DESKTOP).end;
    const path = pathOf(releaseCord(held, 1, DESKTOP, STILL));
    const strides = path
      .slice(1)
      .map((cord, index) =>
        distanceBetween(cord.plug, path[index]?.plug ?? cord.plug),
      );
    const arrival = path.findIndex(
      ({ plug }) => distanceBetween(plug, socket) < 1,
    );
    expect(arrival).toBeGreaterThan(8);
    expect(arrival).toBeLessThan(30);
    expect(strides[0]).toBeLessThan(strides[2] ?? 0);
    expect(Math.max(...strides)).toBeLessThan(
      distanceBetween(hand, socket) / 4,
    );
    expect(path.at(-1)?.plug).toEqual(socket);
    expect(path.length).toBeLessThan(LONGEST_MOTION_TICKS);
  });

  test("a drop away from the sockets falls, swings past the resting place and then stops there", () => {
    const held = carriedCord("codex", [{ x: 500, y: 180 }], 2);
    const released = releaseCord(held, "loose", DESKTOP, STILL);
    const rest = cordRoute(held.agent, "loose", DESKTOP).end;
    const path = pathOf(released);
    expect(Math.max(...path.map(({ plug }) => plug.y))).toBeGreaterThan(220);
    expect(Math.min(...path.map(({ plug }) => plug.x))).toBeLessThan(
      rest.x - 10,
    );
    expect(path.at(-1)?.plug).toEqual(rest);
    expect(path.length).toBeLessThan(LONGEST_MOTION_TICKS);
  });

  test("a hard throw keeps the plug inside the drawn area", () => {
    const held = carriedCord("gemini-cli", [{ x: 700, y: 90 }]);
    const thrown = releaseCord(held, "loose", DESKTOP, { x: 400, y: -300 });
    for (const { plug } of pathOf(thrown))
      expect(keepInside(plug, DESKTOP)).toEqual(plug);
  });

  test.each([
    ["left and above", { x: -300, y: -50 }, { x: 14.4, y: 51.6 }],
    ["right and below", { x: 2000, y: 900 }, { x: 789.6, y: 362.2 }],
    ["inside", { x: 400, y: 200 }, { x: 400, y: 200 }],
  ] as const)("a pointer %s of the area holds the plug at", (_, hand, kept) => {
    const { x, y } = keepInside(hand, DESKTOP);
    expect(x).toBeCloseTo(kept.x, 9);
    expect(y).toBeCloseTo(kept.y, 9);
  });

  test("with reduced motion the plug is at the pointer, and then at its final place, with no motion left", () => {
    const hand = { x: 230, y: 240 };
    const held = finishCord(
      carryCord(hungCord(agentCalled("cursor"), "loose", DESKTOP), hand),
    );
    expect(isCordAtRest(held)).toBe(true);
    expect(pointAt(held.rope, 1)).toEqual(hand);
    const dropped = finishCord(releaseCord(held, 1, DESKTOP, STILL));
    expect(isCordAtRest(dropped)).toBe(true);
    expect(pointAt(dropped.rope, 1)).toEqual({ x: 201, y: 271 });
  });
});

test.each([
  ["desktop", DESKTOP],
  ["phone", PHONE],
])(
  "on a %s board a cord pays out from its short loose length to the full sag at each socket",
  (_, area) => {
    for (const agent of BOARD_AGENTS) {
      const sagAt = (place: CordPlace) => {
        const route = cordRoute(agent, place, area);
        return (
          (cordLength(route, route.end) -
            distanceBetween(route.start, route.end)) /
          area.cordWidth
        );
      };
      expect(sagAt("loose")).toBeCloseTo(1.7, 1);
      for (const socket of SOCKETS) expect(sagAt(socket)).toBeCloseTo(8, 9);
    }
  },
);

describe("a tile at the end of a wide cord", () => {
  const START: Point = { x: -40, y: 144 };
  const HOME: Point = { x: 979, y: 612 };
  const hung = tileCord(hangLoose(START, HOME, 1.012, cordOf("cursor", 34)));

  function lastOf(cord: TileCord): TileCord {
    let last = cord;
    for (
      let tick = 0;
      !isTileAtRest(last) && tick < LONGEST_MOTION_TICKS;
      tick += 1
    )
      last = tickTile(last);
    return last;
  }

  test("the end of the cord is at the hand in each frame, and a long pull pays out more cord", () => {
    const near = tickTile(holdTile(hung, { x: 600, y: 300 }));
    expect(pointAt(near.rope, 1)).toEqual({ x: 600, y: 300 });
    expect(near.rope.length).toBe(hung.rope.length);
    const far = holdTile(near, { x: 1400, y: 800 });
    expect(pointAt(far.rope, 1)).toEqual({ x: 1400, y: 800 });
    expect(far.rope.length).toBeCloseTo(
      distanceBetween(START, { x: 1400, y: 800 }) * 1.01,
      9,
    );
  });

  test("the tile swings back to its place after the release and rests there", () => {
    const dropped = dropTile(holdTile(hung, { x: 700, y: 200 }), STILL);
    expect(isTileAtRest(dropped)).toBe(false);
    const last = lastOf(dropped);
    expect(isTileAtRest(last)).toBe(true);
    expect(last.rope.end).toEqual(HOME);
    expect(last.rope.length).toBe(hung.rope.length);
  });

  test("with reduced motion the tile is back at once", () => {
    const held = finishTile(holdTile(hung, { x: 700, y: 200 }));
    expect(isTileAtRest(held)).toBe(true);
    expect(pointAt(held.rope, 1)).toEqual({ x: 700, y: 200 });
    const last = finishTile(dropTile(held, STILL));
    expect(isTileAtRest(last)).toBe(true);
    expect(pointAt(last.rope, 1)).toEqual(HOME);
  });
});
