import { describe, expect, test } from "bun:test";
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
import { ClosingBand } from "../src/components/marketing/closing-band";
import { Switchboard } from "../src/components/marketing/switchboard";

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

function actionOf(
  kind: BoardAction["kind"],
  id: BoardAgentId,
  target: CordPlace,
): BoardAction {
  if (kind === "press") return press(id);
  if (kind === "place") return place(id, target);
  return pull(id, target === "loose" ? null : target);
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
  test("[control:marketing-cords-one-plug] no socket holds two plugs, and no lamp is on for a plug in a hand, in 400 generated games of 60 moves", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const random = randomFrom(seed);
      const inHand = new Set<BoardAgentId>();
      let board = UNTOUCHED_BOARD;
      for (let move = 0; move < 60; move += 1) {
        const agent = pickFrom(BOARD_AGENTS, random(BOARD_AGENTS.length));
        const { id } = agent;
        const before = placeOf(board.choices, agent);
        const kind = pickFrom(["press", "pull", "place"] as const, random(3));
        const target = pickFrom([...SOCKETS, "loose"] as const, random(7));
        board = nextBoard(board, actionOf(kind, id, target));
        if (kind === "pull") inHand.add(id);
        if (kind === "place") inHand.delete(id);

        const places = placesOn(board);
        const plugged = places.filter((spot) => spot !== "loose");
        expect(new Set(plugged).size).toBe(plugged.length);
        if (kind === "press")
          expect(placeOf(board.choices, agent) !== before).toBe(
            !inHand.has(id),
          );
        const seated = BOARD_AGENTS.filter((other) => !inHand.has(other.id));
        const seats = seated.map((other) => placeOf(board.choices, other));
        for (const socket of SOCKETS)
          if (lampOf(board, socket) === "on") expect(seats).toContain(socket);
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

  test("a press on an agent changes nothing while its plug is in a hand", () => {
    const pulled = boardAfter(pull("cursor", 1));
    expect(nextBoard(pulled, press("cursor"))).toBe(pulled);
    expect(lampsOn(pulled)).toBe("off near on on on off");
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

  test("each grab area is at least 2.75rem (44 CSS px) wide and high, also with a thin cord", () => {
    for (const grab of grabs) expect(grab).toContain(" size-[max(2.75rem,");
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
