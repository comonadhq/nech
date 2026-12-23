import { afterEach, describe, expect, test } from "bun:test";
import {
  listenForDrag,
  type Drag,
} from "../src/components/marketing/cord-drag";
import { removeFakeGlobals, setFakeGlobals } from "./fake-browser";
import { pointerEvent, type PointerFacts } from "./fake-pointer";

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
  const write = (still: string, pulled: string) => (drag: Drag) => {
    const word = drag.isPulled ? pulled : still;
    report.push(`${word} ${drag.at.x},${drag.at.y}`);
  };
  const stop = listenForDrag(handle, {
    onHold: write("hold", "pull"),
    onRelease: (drag) => {
      drops.push(drag);
      write("let go", "drop")(drag);
    },
    onPress: () => report.push("press"),
  });
  const send = (type: string, x: number, y: number, facts: PointerFacts = {}) =>
    handle.dispatchEvent(pointerEvent(type, { x, y }, facts));
  const pressKey = (key: string) =>
    page.dispatchEvent(
      Object.defineProperty(new Event("keydown"), "key", { value: key }),
    );
  return { handle, captured, drops, page, report, send, pressKey, stop };
}

describe("[control:marketing-cord-drag] the pointer on a grab area", () => {
  afterEach(removeFakeGlobals);

  test("a hold starts at the pointerdown with the pointer captured, turns into a pull after a small movement and ends as a drop", () => {
    const { handle, captured, report, send } = dragOn();
    send("pointerdown", 100, 100);
    expect(captured).toEqual([1]);
    expect(handle.dataset).toEqual({ held: "" });
    expect(report).toEqual(["hold 100,100"]);
    send("pointermove", 102, 101);
    send("pointermove", 120, 110);
    send("pointerup", 130, 120, { timeStamp: 90 });
    send("lostpointercapture", 130, 120);
    send("pointermove", 150, 150);
    expect(report).toEqual([
      "hold 100,100",
      "hold 102,101",
      "pull 120,110",
      "drop 130,120",
    ]);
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
    expect(report).toEqual(["hold 100,100", "pull 120,100", "pull 140,100"]);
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
    expect(report).toEqual(["hold 100,100", "pull 160,140", "drop 160,140"]);
  });

  test.each([
    [
      "a short press",
      6,
      {},
      200,
      ["hold 100,100", "hold 106,100", "let go 106,100", "press"],
    ],
    [
      "a long press",
      0,
      {},
      900,
      ["hold 100,100", "hold 100,100", "let go 100,100"],
    ],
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

  test("a page scroll during a hold sends the plug back to the pointer", () => {
    const { page, report, send } = dragOn();
    page.dispatchEvent(new Event("scroll"));
    send("pointerdown", 100, 100);
    page.dispatchEvent(new Event("scroll"));
    send("pointerup", 100, 100);
    page.dispatchEvent(new Event("scroll"));
    expect(report).toEqual([
      "hold 100,100",
      "hold 100,100",
      "let go 100,100",
      "press",
    ]);
  });

  test("a grab area that leaves the page drops nothing later", () => {
    const { report, send, pressKey, stop } = dragOn();
    send("pointerdown", 100, 100);
    send("pointermove", 160, 140);
    stop();
    send("pointermove", 170, 150);
    pressKey("Escape");
    expect(report).toEqual(["hold 100,100", "pull 160,140"]);
  });
});
