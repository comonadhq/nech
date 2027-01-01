import { describe, expect, test } from "bun:test";
import { findStepOfChats, type HistoryStep } from "../src/lib/step-of-chats";

const step = (path: string, sameDocument = true): HistoryStep => ({
  key: path,
  url: `https://app.nech.ai${path}`,
  sameDocument,
});

const CHATS = "/w/acme/chats";

describe("the step that Back to Chats goes to", () => {
  test.each([
    ["Chats directly below", [CHATS, "/w/acme"], CHATS],
    [
      "Chats below a different chat, a talk and an open thread",
      ["/w/acme/channels/a", "/w/acme/communications/t", "/w/acme/dm/b", CHATS],
      CHATS,
    ],
    ["the newest Chats", ["/w/acme/dm/b", CHATS, "/w/acme/work", CHATS], CHATS],
    ["an item on Home below", ["/w/acme?report=1", CHATS], null],
    ["the list of all talks below", ["/w/acme/communications", CHATS], null],
    ["Chats of a different Workspace", ["/w/other/chats"], null],
    [
      "a chat of a different Workspace below",
      ["/w/other/channels/a", CHATS],
      null,
    ],
    ["no step below", [], null],
  ] as const)("%s", (_name, below, key) => {
    expect(
      findStepOfChats(
        below.map((path) => step(path)),
        "acme",
      ),
    ).toBe(key);
  });

  test("a step from before a new load of the page, and a page of a different site, end the search", () => {
    expect(findStepOfChats([step(CHATS, false)], "acme")).toBeNull();
    expect(
      findStepOfChats(
        [{ key: "x", url: null, sameDocument: false }, step(CHATS)],
        "acme",
      ),
    ).toBeNull();
  });

  test("[control:chats-steps] in each mix of steps, Back and the gesture in any order end outside the chats", () => {
    const paths = [
      CHATS,
      "/w/acme/channels/a",
      "/w/acme/channels/a?thread=1",
      "/w/acme/dm/b",
      "/w/acme",
    ];
    const isChat = (path: string | undefined) =>
      path !== undefined && /\/(channels|dm)\//u.test(path);
    const back = (steps: readonly string[]): readonly string[] => {
      const place = steps.length - 1;
      const below = steps
        .slice(0, place)
        .map((path, index) => ({ ...step(path), key: String(index) }))
        .reverse();
      const key = findStepOfChats(below, "acme");
      return key === null
        ? [...steps.slice(0, place), CHATS]
        : steps.slice(0, Number(key) + 1);
    };
    let walks = 0;
    for (const first of paths)
      for (const second of paths)
        for (const third of paths)
          for (const fourth of paths) {
            let steps: readonly string[] = [
              "/w/acme/work",
              first,
              second,
              third,
              fourth,
            ];
            for (let press = 0; steps.length > 1; press += 1) {
              expect(press).toBeLessThan(10);
              const here = steps.at(-1);
              const next = isChat(here) ? back(steps) : steps.slice(0, -1);
              expect(isChat(next.at(-1)) && isChat(here)).toBe(false);
              if (isChat(here)) expect(next.at(-1)).toBe(CHATS);
              steps = next;
            }
            expect(steps).toEqual(["/w/acme/work"]);
            walks += 1;
          }
    expect(walks).toBe(625);
  });
});
