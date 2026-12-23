import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AgentPicksProvider,
  agentsOnTheLine,
  lampOf,
  nextBoard,
  pickedAgents,
  placeOf,
  UNTOUCHED_BOARD,
  type Board,
  type BoardAction,
} from "../src/components/marketing/agent-picks";
import {
  BOARD_AGENTS,
  SOCKETS,
  socketInReach,
  type BoardAgentId,
  type BoardArea,
  type CordPlace,
} from "../src/components/marketing/agents";
import {
  listenForDrag,
  type Drag,
} from "../src/components/marketing/cord-drag";
import { ClosingBand } from "../src/components/marketing/closing-band";
import { Switchboard } from "../src/components/marketing/switchboard";
import { removeFakeGlobals, setFakeGlobals } from "./fake-browser";

const DESKTOP: BoardArea = { width: 804, height: 271, cordWidth: 12 };

function agentCalled(id: BoardAgentId) {
  const agent = BOARD_AGENTS.find((candidate) => candidate.id === id);
  if (agent === undefined) throw new Error(`no agent on the board: ${id}`);
  return agent;
}

function press(id: BoardAgentId): BoardAction {
  return { kind: "press", agent: agentCalled(id) };
}

function place(id: BoardAgentId, to: CordPlace): BoardAction {
  return { kind: "place", agent: agentCalled(id), place: to };
}

function pull(
  id: BoardAgentId,
  aim: Extract<BoardAction, { kind: "pull" }>["aim"],
): BoardAction {
  return { kind: "pull", agent: agentCalled(id), aim };
}

function boardAfter(...actions: readonly BoardAction[]): Board {
  return actions.reduce(nextBoard, UNTOUCHED_BOARD);
}

function placesOn({ choices }: Board): readonly CordPlace[] {
  return BOARD_AGENTS.map((agent) => placeOf(choices, agent));
}

function lampsOn(board: Board): string {
  return SOCKETS.map((socket) => lampOf(board, socket)).join(" ");
}

function randomFrom(seed: number): (count: number) => number {
  let state = seed;
  return (count) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * count);
  };
}

function pickFrom<Item>(items: readonly Item[], index: number): Item {
  const item = items[index];
  if (item === undefined) throw new Error(`no item ${index}`);
  return item;
}

describe("the state of the board", () => {
  test("[control:marketing-cords-one-plug] no socket holds two plugs in 400 generated games of 60 moves", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const random = randomFrom(seed);
      let board = UNTOUCHED_BOARD;
      for (let move = 0; move < 60; move += 1) {
        const agent = pickFrom(BOARD_AGENTS, random(BOARD_AGENTS.length));
        const before = placeOf(board.choices, agent);
        const isPress = random(2) === 0;
        const target = pickFrom([...SOCKETS, "loose"] as const, random(7));
        board = nextBoard(
          board,
          isPress
            ? { kind: "press", agent }
            : { kind: "place", agent, place: target },
        );
        const places = placesOn(board);
        const held = places.filter((spot) => spot !== "loose");
        expect(new Set(held).size).toBe(held.length);
        if (isPress)
          expect(placeOf(board.choices, agent) === "loose").toBe(
            before !== "loose",
          );
      }
    }
  });

  test.each([
    ["at the start", [], [2, 4, "loose", "loose", "loose", 3]],
    [
      "a press uses the home socket",
      [press("cursor")],
      [2, 4, 0, "loose", "loose", 3],
    ],
    [
      "a press uses the nearest free socket when another plug is at home",
      [place("codex", 0), press("cursor")],
      [0, 4, 1, "loose", "loose", 3],
    ],
    [
      "a drop goes into the free socket that the visitor chose",
      [place("gemini-cli", 5)],
      [2, 4, "loose", "loose", 5, 3],
    ],
    [
      "an occupied socket does not accept a plug",
      [place("codex", 4)],
      ["loose", 4, "loose", "loose", "loose", 3],
    ],
  ] as const)("%s", (_, actions, places) => {
    expect(placesOn(boardAfter(...actions))).toEqual([...places]);
  });

  test("the feed and the form follow a plug that the visitor connects by hand", () => {
    const board = boardAfter(
      place("cursor", 1),
      place("codex", "loose"),
      place("northwind", 5),
    );
    expect(agentsOnTheLine(board.choices).map(({ id }) => id)).toEqual([
      "northwind",
      "claude-code",
      "cursor",
    ]);
    expect(pickedAgents(board.choices).map(({ slug }) => slug)).toEqual([
      "cursor",
    ]);
  });

  test("a shown agent goes with the form after the visitor puts its plug back", () => {
    expect(
      pickedAgents(boardAfter(place("codex", 2)).choices).map(
        ({ slug }) => slug,
      ),
    ).toEqual(["codex"]);
  });

  test("a lamp belongs to its socket: on with a plug, near while a pull aims at it, off without", () => {
    expect(lampsOn(UNTOUCHED_BOARD)).toBe("off off on on on off");
    const pulled = boardAfter(pull("codex", null));
    expect(lampsOn(pulled)).toBe("off off off on on off");
    const near = nextBoard(pulled, pull("codex", 1));
    expect(lampsOn(near)).toBe("off near off on on off");
    const placed = nextBoard(near, place("codex", 1));
    expect(lampsOn(placed)).toBe("off on off on on off");
  });

  test("the feed and the form wait for the drop, so nothing moves under the pointer", () => {
    const board = boardAfter(pull("codex", null));
    expect(board.choices).toBe(UNTOUCHED_BOARD.choices);
  });
});

describe("the socket that a drop reaches", () => {
  test.each([
    ["the nearest one in reach", SOCKETS, { x: 190, y: 250 }, 1],
    ["no socket when the plug is too far", SOCKETS, { x: 201, y: 200 }, null],
    [
      "the nearest free one when the nearest is occupied",
      [0, 2, 3, 4, 5],
      { x: 210, y: 271 },
      2,
    ],
  ] as const)("%s", (_, free, plug, socket) => {
    const reach = socket === 2 ? 140 : 60;
    expect(socketInReach(free, plug, reach, DESKTOP)).toBe(socket);
  });
});

interface PointerFacts {
  readonly pointerId?: number;
  readonly pointerType?: "mouse" | "touch";
  readonly button?: number;
  readonly timeStamp?: number;
}

function fakeHandle() {
  const captured: number[] = [];
  class FakeHandle extends EventTarget {
    readonly dataset = {};
    readonly hasPointerCapture = (id: number) => captured.includes(id);
    readonly setPointerCapture = (id: number) => {
      captured.push(id);
    };
    readonly releasePointerCapture = (id: number) => {
      captured.splice(captured.indexOf(id), 1);
    };
  }
  const page = new EventTarget();
  setFakeGlobals({ HTMLElement: FakeHandle, window: page });
  const handle: unknown = new FakeHandle();
  if (!(handle instanceof HTMLElement)) throw new Error("no fake handle");
  return { handle, captured, page };
}

function dragOn() {
  const { handle, captured, page } = fakeHandle();
  const report: string[] = [];
  const drops: Drag[] = [];
  const write = (word: string) => (drag: Drag) => {
    report.push(`${word} ${drag.at.x},${drag.at.y}`);
  };
  const stop = listenForDrag(handle, {
    onPull: write("pull"),
    onDrop: (drag) => {
      drops.push(drag);
      write("drop")(drag);
    },
    onPress: () => report.push("press"),
  });
  const send = (type: string, x: number, y: number, facts: PointerFacts = {}) =>
    handle.dispatchEvent(
      Object.defineProperties(new Event(type), {
        clientX: { value: x },
        clientY: { value: y },
        pointerId: { value: facts.pointerId ?? 1 },
        pointerType: { value: facts.pointerType ?? "mouse" },
        button: { value: facts.button ?? 0 },
        timeStamp: { value: facts.timeStamp ?? 0 },
      }),
    );
  const pressKey = (key: string) =>
    page.dispatchEvent(
      Object.defineProperty(new Event("keydown"), "key", { value: key }),
    );
  return { handle, captured, drops, page, report, send, pressKey, stop };
}

describe("the pointer on a grab area", () => {
  afterEach(removeFakeGlobals);

  test("a pull starts after a small movement, captures the pointer and ends as a drop", () => {
    const { handle, captured, report, send } = dragOn();
    send("pointerdown", 100, 100);
    expect(captured).toEqual([1]);
    expect(handle.dataset).toEqual({ held: "" });
    send("pointermove", 102, 101);
    expect(report).toEqual([]);
    send("pointermove", 120, 110);
    send("pointerup", 130, 120, { timeStamp: 90 });
    send("lostpointercapture", 130, 120);
    send("pointermove", 150, 150);
    expect(report).toEqual(["pull 120,110", "drop 130,120"]);
    expect(handle.dataset).toEqual({});
    expect(captured).toEqual([]);
  });

  test.each([
    ["at once", 16, 1.5],
    ["after a pause", 400, 0],
  ])(
    "a drop %s after a quick pull throws the plug with the speed of the hand",
    (_, waitMs, speed) => {
      const { drops, send } = dragOn();
      send("pointerdown", 100, 100);
      for (let step = 1; step <= 20; step += 1)
        send("pointermove", 100 + step * 24, 100, { timeStamp: step * 16 });
      const end = waitMs === 16 ? 604 : 580;
      send("pointerup", end, 100, { timeStamp: 320 + waitMs });
      expect(drops[0]?.speedPerMs.x).toBeCloseTo(speed, 2);
      expect(drops[0]?.speedPerMs.y).toBe(0);
    },
  );

  test("a second pointer can not take, move or drop a cord that another pointer holds", () => {
    const { captured, report, send } = dragOn();
    const second = { pointerId: 2 } as const;
    send("pointerdown", 100, 100);
    send("pointermove", 120, 100);
    send("pointerdown", 300, 300, second);
    send("pointermove", 310, 310, second);
    send("pointerup", 310, 310, second);
    send("lostpointercapture", 310, 310, second);
    expect(captured).toEqual([1]);
    send("pointermove", 140, 100);
    expect(report).toEqual(["pull 120,100", "pull 140,100"]);
  });

  test.each([
    ["pointercancel", "pointercancel"],
    ["lost capture", "lostpointercapture"],
    ["Escape", "Escape"],
  ])("%s ends the pull as one drop at the last place", (_, cause) => {
    const { report, send, pressKey } = dragOn();
    send("pointerdown", 100, 100);
    send("pointermove", 160, 140);
    if (cause === "Escape") pressKey(cause);
    else send(cause, 0, 0);
    send("pointermove", 200, 200);
    send("pointerup", 200, 200);
    pressKey("Escape");
    expect(report).toEqual(["pull 160,140", "drop 160,140"]);
  });

  test.each([
    ["a short press", 6, {}, 200, ["press"]],
    ["a long press", 0, {}, 900, []],
    ["a press with the right button", 0, { button: 2 }, 50, []],
  ] as const)(
    "%s without a pull, by a finger that trembles %s px",
    (_, tremble, facts, heldMs, expected) => {
      const { report, send } = dragOn();
      const finger = { pointerType: "touch", ...facts } as const;
      send("pointerdown", 100, 100, finger);
      send("pointermove", 100 + tremble, 100, finger);
      send("pointerup", 100 + tremble, 100, { ...finger, timeStamp: heldMs });
      expect(report).toEqual([...expected]);
    },
  );

  test("a page scroll during a pull sends the plug back to the pointer", () => {
    const { page, report, send } = dragOn();
    page.dispatchEvent(new Event("scroll"));
    send("pointerdown", 100, 100);
    send("pointermove", 160, 140);
    page.dispatchEvent(new Event("scroll"));
    send("pointerup", 160, 140);
    page.dispatchEvent(new Event("scroll"));
    expect(report).toEqual(["pull 160,140", "pull 160,140", "drop 160,140"]);
  });

  test("a grab area that leaves the page drops nothing later", () => {
    const { report, send, pressKey, stop } = dragOn();
    send("pointerdown", 100, 100);
    send("pointermove", 160, 140);
    stop();
    send("pointermove", 170, 150);
    pressKey("Escape");
    expect(report).toEqual(["pull 160,140"]);
  });
});

describe("the grab areas on the board", () => {
  const html = renderToStaticMarkup(
    createElement(AgentPicksProvider, null, createElement(Switchboard)),
  );
  const tags = html.match(/<[a-z][^>]*>/g) ?? [];
  const grabs = tags.filter((tag) => tag.includes("data-grab="));

  test("only the 6 grab areas stop the touch scroll, and the board itself does not", () => {
    expect(grabs).toHaveLength(6);
    expect(tags.filter((tag) => /\btouch-/.test(tag))).toEqual(grabs);
  });

  test("the grab areas are hidden from assistive technology and out of the tab order", () => {
    const layer = html.slice(0, html.indexOf("data-grab="));
    expect(layer.lastIndexOf('<div aria-hidden="true"')).toBeGreaterThan(
      layer.lastIndexOf("<button"),
    );
    for (const grab of grabs) expect(grab).not.toMatch(/tabindex|role=|<a|<b/i);
  });

  test("one line under the sockets tells the visitor what to do, outside the flow of the page", () => {
    const hint =
      /<p class="([^"]*)">Drag a plug into any socket, or press an agent\.<\/p>/.exec(
        html,
      );
    expect(hint?.[1]?.split(" ")).toContain("absolute");
  });
});

test("the three tiles of the closing band can be dragged, and stay out of the tab order", () => {
  const html = renderToStaticMarkup(
    createElement(ClosingBand, { action: null }),
  );
  const tiles = html.match(/<span[^>]*mk-woven-end[^>]*>/g) ?? [];
  expect(tiles).toHaveLength(3);
  for (const tile of tiles) {
    expect(tile).toContain('aria-hidden="true"');
    expect(tile).toMatch(/\bpointer-events-auto\b.*\btouch-none\b/);
    expect(tile).not.toMatch(/tabindex|role=/i);
  }
  expect(html.match(/touch-none/g)).toHaveLength(3);
});
