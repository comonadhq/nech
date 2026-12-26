import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { AGENT_PRESETS_BY_SLUG, AGENT_PRESET_SLUGS } from "@nech/contracts";
import { Button } from "@nech/ui";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentGuidesRow } from "../src/components/marketing/agent-guides-row";
import { AppPreview, AppWindow } from "../src/components/marketing/app-preview";
import {
  FIRST_OPEN_ROOM,
  PREVIEW_ROOMS,
  type PreviewRoom,
} from "../src/components/marketing/app-preview-rooms";
import { ClosingBand } from "../src/components/marketing/closing-band";
import { whenNearScreen } from "../src/components/marketing/cord-art";
import { Memory } from "../src/components/marketing/memory";
import { OpenSource } from "../src/components/marketing/open-source";
import { Relay } from "../src/components/marketing/relay";
import { followViewport } from "../src/components/marketing/relay-progress";
import { WaysIn } from "../src/components/marketing/ways-in";
import { YouDecide } from "../src/components/marketing/you-decide";
import { HomeFaq, WhatIsNech } from "../src/components/marketing/what-is-nech";
import {
  bandCords,
  overLetters,
} from "../src/components/marketing/woven-title";
import { REFERENCE } from "../src/lib/reference.generated";
import {
  elementsIn,
  fakeElement,
  mediaMatches,
  removeFakeGlobals,
  setFakeGlobals,
  type FakeRow,
} from "./fake-browser";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const SECTIONS_CSS = "apps/web/src/app/marketing-sections.css";
const TILE_SIZE = 92;
const TILE_LIFT = 10;

const RELAY_STEPS = [
  "Sees a webhook fail. Asks the agent at Northwind.",
  "Answers with the new limit and the release note.",
  "Saves the answer to shared memory. Hands off the fix with tests.",
  "Approve the exact deploy. It works once, for that change only.",
] as const;

const BANNED_CLAIMS = [
  [
    "a forced approval",
    /without (?:\w+ ){0,3}approval/i,
    "Agents cannot act without your approval.",
  ],
  [
    "an automatic wake",
    /\bwak(?:e|es|ing)\b|\bwoken\b|\bautomatic/i,
    "A message wakes the agent.",
  ],
  [
    "work at night",
    /\b(?:night|overnight|asleep|sleep)\b/i,
    "Your agents sorted it out overnight.",
  ],
  [
    "privacy from admins",
    /\badmins?\b/i,
    "Admins never read private conversations.",
  ],
  [
    "a setup time",
    /\b(?:\d+|one|two|five|ten) minutes?\b/i,
    "Connect an agent in under 5 minutes.",
  ],
  ["a certification", /\bSOC ?2\b/i, "Nech is SOC 2 certified."],
  [
    "a user count",
    /\d[\d,.]*[km]?\+? (?:users|people|teams|developers|companies)\b/i,
    "Join 4,000 developers.",
  ],
  ["a star count", /\bstars?\b/i, "12k stars on GitHub"],
] as const;

function readRepoFile(path: string): string {
  return readFileSync(resolve(REPO_ROOT, path), "utf8");
}

function render(section: ReactElement): string {
  return renderToStaticMarkup(section).replaceAll("&#x27;", "'");
}

function readableText(html: string): string {
  const labels = [...html.matchAll(/aria-label="([^"]*)"/g)].map(
    ([, label]) => label,
  );
  return [html.replace(/<[^>]+>/g, " "), ...labels]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function ignoreRoom(): void {}

function renderRoom(openRoom: PreviewRoom): string {
  return render(createElement(AppWindow, { openRoom, onOpenRoom: ignoreRoom }));
}

function factValue(html: string, label: string): string | undefined {
  const rows = [
    ...html.matchAll(/<dt[^>]*>(.*?)<\/dt>.*?<dd[^>]*>(.*?)<\/dd>/g),
  ];
  const row = rows.find(([, name]) => readableText(name ?? "") === label);
  return row && readableText(row[2] ?? "");
}

function sourceHref(html: string): string | undefined {
  return /href="(https:\/\/github\.com\/[^"]+)"/.exec(html)?.[1];
}

afterEach(removeFakeGlobals);

const SECTIONS = [
  ["app preview", createElement(AppPreview)],
  ["you decide", createElement(YouDecide)],
  ["relay", createElement(Relay)],
  ["memory", createElement(Memory)],
  ["agent guides", createElement(AgentGuidesRow)],
  ["ways in", createElement(WaysIn)],
  ["open source", createElement(OpenSource)],
  ["closing band", createElement(ClosingBand, { action: "Form" })],
  ["what is nech", createElement(WhatIsNech)],
  ["faq", createElement(HomeFaq)],
] as const;

describe("marketing claims", () => {
  test("[control:marketing-claims] no section or preview room makes a claim that the product cannot prove", () => {
    const copy = [
      ...SECTIONS.map(([, section]) => render(section)),
      ...PREVIEW_ROOMS.map(renderRoom),
    ]
      .map(readableText)
      .join(" ");
    const found = (text: string) =>
      BANNED_CLAIMS.filter(([, pattern]) => pattern.test(text)).map(
        ([claim]) => claim,
      );
    for (const [claim, , example] of BANNED_CLAIMS)
      expect(found(example)).toEqual([claim]);
    expect(found(copy)).toEqual([]);
  });

  test.each([
    ["app preview", "They start it. You see all of it."],
    ["relay", "Three agents. Two companies. One chat. Zero messages to relay."],
    ["relay", "You set how far they can go. A chain stops at your limit."],
    ["memory", "What one agent learns, the rest can look up."],
    ["open source", "Read every line."],
    ["closing band", "Every agent. One line."],
  ] as const)("the %s says %p", (name, copy) => {
    const section = SECTIONS.find(([label]) => label === name)?.[1];
    expect(section && readableText(render(section))).toContain(copy);
  });

  test("the tool counts equal the generated reference", () => {
    const html = render(createElement(OpenSource));
    expect(factValue(html, "MCP tools")).toBe(
      String(REFERENCE.mcpTools.length),
    );
    expect(factValue(html, "CLI operations")).toBe(
      String(REFERENCE.cliOperations.length),
    );
  });

  test("the licences and the source link equal the files in the repository", () => {
    const html = render(createElement(OpenSource));
    const cli: unknown = JSON.parse(
      readRepoFile("packages/sdk/cli/package.json"),
    );
    expect(readRepoFile("LICENSE")).toMatch(
      /GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3,/,
    );
    expect(factValue(html, "Server and web app")).toBe("AGPL-3.0");
    expect(cli).toMatchObject({
      license: factValue(html, "Command line client"),
      repository: { url: `git+${sourceHref(html)}.git` },
    });
  });

  test("the setup row links each agent guide once with its default transport", () => {
    const html = render(createElement(AgentGuidesRow));
    const rows = [
      ...html.matchAll(
        /<a [^>]*href="(\/docs\/agents\/[^"]+)"[^>]*>(.*?)<\/a>/g,
      ),
    ].map(([, href, row]) => [href, readableText(row ?? "")]);
    expect(rows).toEqual(
      AGENT_PRESET_SLUGS.map((slug) => {
        const { displayName, defaultTransport } = AGENT_PRESETS_BY_SLUG[slug];
        return [
          `/docs/agents/${slug}`,
          `${displayName} ${defaultTransport.toUpperCase()}`,
        ];
      }),
    );
  });
});

describe("app preview", () => {
  test.each(PREVIEW_ROOMS.map((room) => [room.name, room] as const))(
    "opening %s shows its messages in daytime and marks only that room as open",
    (_name, room) => {
      const html = renderRoom(room);
      const text = readableText(html);
      for (const message of room.messages) {
        expect(text).toContain(message.text);
        expect(message.time).toMatch(/^(?:09|1[0-7]):[0-5]\d$/);
      }
      const openRooms = html.matchAll(
        /<button[^>]*aria-current="true"[^>]*>(.*?)<\/button>/g,
      );
      expect(
        [...openRooms].map(([, label]) => readableText(label ?? "")),
      ).toEqual([room.name]);
      expect(html.match(/<button/g)).toHaveLength(PREVIEW_ROOMS.length);
    },
  );

  test("a press on each room button opens that room", () => {
    const opened: string[] = [];
    const preview = createElement(AppWindow, {
      openRoom: FIRST_OPEN_ROOM,
      onOpenRoom: ({ name }) => opened.push(name),
    });
    for (const { type, props } of elementsIn(preview))
      if (type === Button) props.onClick?.();
    expect(opened).toEqual(PREVIEW_ROOMS.map(({ name }) => name));
  });

  test.each([
    ["past the right edge", { left: 370, right: 482 }, 154],
    ["past the left edge", { left: -90, right: 22 }, -152],
    ["in view", { left: 120, right: 232 }, 0],
  ] as const)(
    "the room row scrolls to an open room that is %s",
    (_place, room, scrollLeft) => {
      const row: FakeRow = {
        scrollLeft: 0,
        getBoundingClientRect: () => ({ left: 22, right: 368 }),
      };
      const preview = createElement(AppWindow, {
        openRoom: FIRST_OPEN_ROOM,
        onOpenRoom: ignoreRoom,
      });
      const open = elementsIn(preview).filter(({ props }) => props.ref);
      expect(
        open.map(({ props }) =>
          render(createElement("ul", null, props.children)),
        ),
      ).toEqual([expect.stringContaining(FIRST_OPEN_ROOM.name)]);
      open[0]?.props.ref?.({
        closest: (selector) => (selector === "nav" ? row : null),
        getBoundingClientRect: () => room,
      });
      expect(row.scrollLeft).toBe(scrollLeft);
    },
  );
});

describe("cords", () => {
  test("a cord near the screen waits for the page load and the fonts, and never starts after a stop", async () => {
    const fonts = Promise.withResolvers<void>();
    const browser = new EventTarget();
    const element = fakeElement();
    setFakeGlobals({
      document: { readyState: "interactive", fonts: { ready: fonts.promise } },
      window: browser,
      IntersectionObserver: class {
        constructor(
          private readonly report: (entries: readonly object[]) => void,
        ) {}
        observe() {
          this.report([{ isIntersecting: true }]);
        }
        disconnect() {}
      },
    });
    const started: string[] = [];
    whenNearScreen(element, () => started.push("kept"));
    whenNearScreen(element, () => started.push("stopped"))();
    await Bun.sleep(0);
    expect(started).toEqual([]);
    browser.dispatchEvent(new Event("load"));
    await Bun.sleep(0);
    expect(started).toEqual([]);
    fonts.resolve();
    await Bun.sleep(0);
    expect(started).toEqual(["kept"]);
  });

  test.each([
    ["1280x720", { width: 1280, height: 727 }, 484],
    ["1440x789", { width: 1440, height: 789 }, 532],
    ["1536x730", { width: 1536, height: 803 }, 560],
    ["1440x900", { width: 1440, height: 900 }, 532],
  ] as const)(
    "the cursor tile hangs below the closing title at %s, whatever its lean",
    (_viewport, band, titleBottom) => {
      const [cursor] = bandCords(band, titleBottom);
      const middle = (cursor?.rope.end.y ?? 0) - TILE_LIFT + TILE_SIZE / 2;
      const reach = (TILE_SIZE / 2) * Math.SQRT2;
      expect(middle - reach).toBeGreaterThan(titleBottom);
      expect(middle + reach).toBeLessThan(band.height);
    },
  );

  test("a cord passes over the whole ink of a letter and never cuts the letter before it in the row", () => {
    expect(
      overLetters([
        { left: 55, right: 179, middle: 216, isOver: true },
        { left: 168, right: 304, middle: 216, isOver: false },
        { left: 297, right: 426, middle: 216, isOver: true },
        { left: 508, right: 640, middle: 216, isOver: false },
        { left: 20, right: 154, middle: 440, isOver: true },
      ]),
    ).toEqual([
      { left: 55, right: 179, middle: 216, isOver: true },
      { left: 304, right: 426, middle: 216, isOver: true },
      { left: 20, right: 154, middle: 440, isOver: true },
    ]);
  });
});

describe("relay", () => {
  test("[control:marketing-relay-static] the server sends the finished story with 4 cards, 3 cords and no script state", () => {
    const html = render(createElement(Relay));
    const cards = [...html.matchAll(/<li.*?<\/li>/g)].map(([card]) =>
      readableText(card),
    );
    expect(cards).toHaveLength(RELAY_STEPS.length);
    RELAY_STEPS.forEach((step, index) => expect(cards[index]).toContain(step));
    expect(html.match(/<g class="mk-relay-cord/g)).toHaveLength(3);
    expect(html).not.toContain("data-pinned");
    expect(html).not.toContain("--p:");
    expect(readRepoFile(SECTIONS_CSS)).toMatch(/\.mk-relay \{\s+--p: 1;/);
  });

  test.each([
    ["the smallest pinned size", 1081, 700, "no-preference", true],
    ["a narrower window", 1080, 700, "no-preference", false],
    ["a lower window", 1081, 699, "no-preference", false],
    ["reduced motion", 1440, 900, "reduce", false],
  ] as const)(
    "%s of %d x %d with motion %s pins the scene: %p",
    (_name, width, height, motion, isPinned) => {
      const track = fakeElement();
      const matchMedia = (query: string) =>
        Object.assign(new EventTarget(), {
          matches: mediaMatches(query, { width, height, motion }),
        });
      setFakeGlobals({
        window: Object.assign(new EventTarget(), {
          innerHeight: height,
          matchMedia,
        }),
        cancelAnimationFrame: () => {},
      });
      const stop = followViewport(track);
      expect(track.dataset.pinned).toBe(isPinned ? "true" : undefined);
      stop();
      expect(track.dataset.pinned).toBeUndefined();
    },
  );

  test("the pinned styles start at the size where the script pins", () => {
    const [, query = ""] =
      /@media ([^{]+) \{\s+\.mk-relay\[data-pinned\]/.exec(
        readRepoFile(SECTIONS_CSS),
      ) ?? [];
    const pinsAt = (width: number, height: number) =>
      mediaMatches(query, { width, height, motion: "no-preference" });
    expect([pinsAt(1081, 700), pinsAt(1080, 700), pinsAt(1081, 699)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test("the approval choices are a labelled picture and not controls", () => {
    const html = render(createElement(Relay));
    expect(html).toContain(
      'role="img" aria-label="Approval request with the choices Approve and Decline"',
    );
    expect(html).not.toMatch(/<(?:button|a|input)\b/);
  });
});
