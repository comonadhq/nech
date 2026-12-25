import { afterEach, describe, expect, test } from "bun:test";
import {
  lampOf,
  nextBoard,
  placeOf,
  UNTOUCHED_BOARD,
  type Board,
} from "../src/components/marketing/agent-picks";
import {
  BOARD_AGENTS,
  SOCKETS,
  type BoardAgentId,
  type CordPlace,
} from "../src/components/marketing/agents";
import { createCordBoard } from "../src/components/marketing/cord-board";
import { startWeave } from "../src/components/marketing/woven-title";
import type { Point } from "../src/lib/rope";
import { removeFakeGlobals, setFakeGlobals } from "./fake-browser";
import { pointerEvent, type PointerFacts } from "./fake-pointer";

const FRAME_MS = 17;
const SWING_FRAMES = 600;
const CURSOR_LOOSE: Point = { x: 354.2, y: 72 };

interface Size {
  width: number;
  readonly height: number;
}

type Motion = "no-preference" | "reduce";

function fakePage(motion: Motion) {
  let nowMs = 0;
  let frames: FrameRequestCallback[] = [];
  const resizeReports: (() => void)[] = [];

  class FakePen {
    readonly canvas = { width: 0, height: 0, style: {} };
  }
  const fakePen: unknown = new Proxy(new FakePen(), {
    get: (target, key) => (key in target ? Reflect.get(target, key) : () => {}),
  });
  class FakeElement extends EventTarget {
    readonly dataset: DOMStringMap = {};
    readonly style = { transform: "" };
    readonly children = [];
    readonly offsetTop = 0;
    readonly getContext = () => fakePen;
    readonly setPointerCapture = () => {};
    readonly releasePointerCapture = () => {};
    readonly hasPointerCapture = () => false;
    constructor(readonly size: Size) {
      super();
    }
    get clientWidth() {
      return this.size.width;
    }
    get clientHeight() {
      return this.size.height;
    }
    get offsetWidth() {
      return this.size.width;
    }
    get offsetHeight() {
      return this.size.height;
    }
    readonly getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      bottom: this.size.height,
    });
  }
  class FakeResizeObserver {
    constructor(readonly report: () => void) {}
    readonly observe = () => {
      resizeReports.push(this.report);
      this.report();
    };
    readonly disconnect = () => {};
  }
  class FakeIntersectionObserver {
    constructor(
      readonly report: (entries: readonly { isIntersecting: true }[]) => void,
    ) {}
    readonly observe = () => this.report([{ isIntersecting: true }]);
    readonly disconnect = () => {};
  }

  setFakeGlobals({
    HTMLElement: FakeElement,
    HTMLCanvasElement: FakeElement,
    CanvasRenderingContext2D: FakePen,
    ResizeObserver: FakeResizeObserver,
    IntersectionObserver: FakeIntersectionObserver,
    window: Object.assign(new EventTarget(), {
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: motion === "reduce" }),
    }),
    document: { createRange: () => null },
    performance: { now: () => nowMs },
    getComputedStyle: () => ({ getPropertyValue: () => "12px" }),
    requestAnimationFrame: (frame: FrameRequestCallback) => frames.push(frame),
    cancelAnimationFrame: () => {
      frames = [];
    },
  });

  return {
    element: (size: Size): HTMLElement => {
      const element: unknown = new FakeElement(size);
      if (!(element instanceof HTMLElement)) throw new Error("no fake element");
      return element;
    },
    canvas: (): HTMLCanvasElement => {
      const canvas: unknown = new FakeElement({ width: 0, height: 0 });
      if (!(canvas instanceof HTMLCanvasElement))
        throw new Error("no fake canvas");
      return canvas;
    },
    pen: (): CanvasRenderingContext2D => {
      if (!(fakePen instanceof CanvasRenderingContext2D))
        throw new Error("no fake pen");
      return fakePen;
    },
    reportResize: () => {
      for (const report of resizeReports) report();
    },
    runFrames: (count: number) => {
      for (let frame = 0; frame < count; frame += 1) {
        nowMs += FRAME_MS;
        const due = frames;
        frames = [];
        for (const draw of due) draw(nowMs);
      }
    },
  };
}

function placeInPage({ style }: HTMLElement): Point {
  const [, x, y] = /^translate\((.+?)px, (.+?)px\)/.exec(style.transform) ?? [];
  return { x: Number(x), y: Number(y) };
}

function distanceBetween(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

function boardInPage(motion: Motion = "no-preference") {
  const page = fakePage(motion);
  const area: Size = { width: 804, height: 271 };
  const handles = new Map(
    BOARD_AGENTS.map(({ id }) => [id, page.element({ width: 65, height: 65 })]),
  );
  let board: Board = UNTOUCHED_BOARD;
  const cords = createCordBoard({
    element: page.element(area),
    panel: page.element({ width: 804, height: 391 }),
    pen: page.pen(),
    handles,
    act: (action) => {
      const { choices } = board;
      board = nextBoard(board, action);
      if (board.choices !== choices) cords.follow(board.choices);
    },
  });
  cords.start(true);
  page.runFrames(SWING_FRAMES);

  const handleOf = (id: BoardAgentId) => {
    const handle = handles.get(id);
    if (handle === undefined) throw new Error(`no grab area: ${id}`);
    return handle;
  };
  return {
    resizeTo: (width: number) => {
      area.width = width;
      page.reportResize();
    },
    runFrames: page.runFrames,
    send: (id: BoardAgentId, type: string, at: Point, facts?: PointerFacts) =>
      handleOf(id).dispatchEvent(pointerEvent(type, at, facts)),
    plugOf: (id: BoardAgentId) => placeInPage(handleOf(id)),
    places: (): readonly CordPlace[] =>
      BOARD_AGENTS.map((agent) => placeOf(board.choices, agent)),
    lamps: () => SOCKETS.map((socket) => lampOf(board, socket)).join(" "),
  };
}

function bandInPage(motion: Motion = "no-preference") {
  const page = fakePage(motion);
  const area: Size = { width: 1440, height: 900 };
  const tile = page.element({ width: 96, height: 96 });
  startWeave({
    band: page.element(area),
    title: page.element({ width: 1344, height: 540 }),
    back: page.canvas(),
    front: page.canvas(),
    ends: [tile],
  });
  return {
    resizeTo: (width: number) => {
      area.width = width;
      page.reportResize();
    },
    runFrames: page.runFrames,
    send: (type: string, at: Point, facts?: PointerFacts) =>
      tile.dispatchEvent(pointerEvent(type, at, facts)),
    tilePlace: () => placeInPage(tile),
  };
}

function movedBy({ x, y }: Point, across: number, down: number): Point {
  return { x: x + across, y: y + down };
}

afterEach(removeFakeGlobals);

describe("[control:marketing-cord-board] a plug between the pointer and the state of the board", () => {
  test.each([
    ["a mouse", "mouse", 40, "near", 1, { x: 201, y: 271 }],
    ["a finger", "touch", 66, "near", 1, { x: 201, y: 271 }],
    ["a mouse too far away", "mouse", 66, "off", "loose", CURSOR_LOOSE],
  ] as const)(
    "%s pulls the plug of Cursor to socket 1 and lets go",
    (_, pointerType, distance, lamp, place, rest) => {
      const { lamps, places, plugOf, runFrames, send } = boardInPage();
      const hand = { x: 201, y: 271 - distance };
      expect(plugOf("cursor").x).toBeCloseTo(CURSOR_LOOSE.x, 9);
      send("cursor", "pointerdown", CURSOR_LOOSE, { pointerType });
      send("cursor", "pointermove", hand, { pointerType, timeStamp: 100 });
      runFrames(30);
      expect(plugOf("cursor")).toEqual(hand);
      expect(lamps()).toBe(`off ${lamp} on on on off`);
      send("cursor", "pointerup", hand, { pointerType, timeStamp: 900 });
      expect(places()).toEqual([2, 4, place, "loose", "loose", 3]);
      runFrames(SWING_FRAMES);
      expect(distanceBetween(plugOf("cursor"), rest)).toBeLessThan(1e-9);
    },
  );

  test("a drop on an occupied socket leaves the plug loose and the other plug in place", () => {
    const { lamps, places, runFrames, send } = boardInPage();
    const socket = { x: 335, y: 271 };
    send("cursor", "pointerdown", CURSOR_LOOSE);
    send("cursor", "pointermove", socket, { timeStamp: 100 });
    runFrames(30);
    expect(lamps()).toBe("off off on on on off");
    send("cursor", "pointerup", socket, { timeStamp: 900 });
    expect(places()).toEqual([2, 4, "loose", "loose", "loose", 3]);
  });

  test("a short press on a plug toggles its cord, and the plug goes to the home socket and back", () => {
    const { places, plugOf, runFrames, send } = boardInPage();
    const press = (at: Point) => {
      send("cursor", "pointerdown", at);
      send("cursor", "pointerup", at, { timeStamp: 90 });
      runFrames(SWING_FRAMES);
    };
    press(CURSOR_LOOSE);
    expect(places()).toEqual([2, 4, 0, "loose", "loose", 3]);
    expect(distanceBetween(plugOf("cursor"), { x: 67, y: 271 })).toBe(0);
    press({ x: 67, y: 271 });
    expect(places()).toEqual([2, 4, "loose", "loose", "loose", 3]);
    expect(distanceBetween(plugOf("cursor"), CURSOR_LOOSE)).toBeLessThan(1e-9);
  });
});

describe("a plug that is caught while it moves", () => {
  const FAR: Point = { x: 740, y: 140 };

  test.each([
    ["swings to its resting place", FAR, 900, "loose", CURSOR_LOOSE],
    ["goes to a socket", CURSOR_LOOSE, 90, 0, { x: 67, y: 271 }],
  ] as const)(
    "it %s, stops in the hand, and moves on after a release without a pull",
    (_, from, releasedAtMs, place, rest) => {
      const { places, plugOf, runFrames, send } = boardInPage();
      send("cursor", "pointerdown", CURSOR_LOOSE);
      if (from === FAR) send("cursor", "pointermove", from, { timeStamp: 100 });
      runFrames(30);
      send("cursor", "pointerup", from, { timeStamp: releasedAtMs });
      runFrames(9);

      const caught = plugOf("cursor");
      expect(distanceBetween(caught, rest)).toBeGreaterThan(50);
      const hand = movedBy(caught, 9, 12);
      send("cursor", "pointerdown", hand, { timeStamp: 1000 });
      for (let frame = 0; frame < 30; frame += 1) {
        runFrames(1);
        expect(distanceBetween(plugOf("cursor"), hand)).toBeLessThan(15.001);
      }
      expect(plugOf("cursor")).toEqual(hand);

      send("cursor", "pointerup", hand, { timeStamp: 1600 });
      expect(places()).toEqual([2, 4, place, "loose", "loose", 3]);
      runFrames(SWING_FRAMES);
      expect(distanceBetween(plugOf("cursor"), rest)).toBeLessThan(1e-9);
    },
  );
});

test("a tile that is caught in its swing stops in the hand, and then follows it at the distance of the catch", () => {
  const { runFrames, send, tilePlace } = bandInPage();
  const home = tilePlace();
  send("pointerdown", home);
  send("pointermove", movedBy(home, -420, -200), { timeStamp: 100 });
  runFrames(18);
  send("pointerup", movedBy(home, -420, -200), { timeStamp: 900 });
  runFrames(12);

  const caught = tilePlace();
  expect(distanceBetween(caught, home)).toBeGreaterThan(100);
  const hand = movedBy(caught, 7, 40);
  send("pointerdown", hand, { timeStamp: 1000 });
  runFrames(9);
  expect(distanceBetween(tilePlace(), caught)).toBeLessThan(1e-9);
  send("pointermove", movedBy(hand, -60, -40), { timeStamp: 1150 });
  runFrames(1);
  expect(distanceBetween(tilePlace(), movedBy(caught, -60, -40))).toBeLessThan(
    1e-9,
  );
});

describe.each(["no-preference", "reduce"] as const)(
  "a resize during a pull, with the motion setting %s",
  (motion) => {
    test("leaves the plug in the hand and lights the lamp that is near now", () => {
      const { lamps, plugOf, resizeTo, runFrames, send } = boardInPage(motion);
      const hand = { x: 215, y: 231 };
      send("codex", "pointerdown", { x: 335, y: 271 });
      send("codex", "pointermove", hand, { timeStamp: 100 });
      runFrames(30);
      expect(lamps()).toBe("off near off on on off");
      resizeTo(600);
      expect(plugOf("codex")).toEqual(hand);
      expect(lamps()).toBe("off off near on on off");
      runFrames(SWING_FRAMES);
      expect(plugOf("codex")).toEqual(hand);
    });

    test("leaves the tile in the hand", () => {
      const { resizeTo, runFrames, send, tilePlace } = bandInPage(motion);
      const home = tilePlace();
      const pulled = movedBy(home, -420, -200);
      send("pointerdown", home);
      send("pointermove", pulled, { timeStamp: 100 });
      runFrames(30);
      resizeTo(1200);
      expect(distanceBetween(tilePlace(), pulled)).toBeLessThan(1e-9);
      runFrames(SWING_FRAMES);
      expect(distanceBetween(tilePlace(), pulled)).toBeLessThan(1e-9);
    });
  },
);
