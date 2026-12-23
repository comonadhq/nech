import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import {
  AgentPicksProvider,
  agentsOnTheLine,
  nextBoard,
  pickedAgents,
  UNTOUCHED_BOARD,
  type AgentChoices,
} from "../src/components/marketing/agent-picks";
import {
  BOARD_AGENTS,
  cordRoute,
  type BoardAgentId,
} from "../src/components/marketing/agents";
import {
  aimCord,
  finishCord,
  hungCord,
  isCordAtRest,
  tickCord,
  type DrawnArea,
} from "../src/components/marketing/cord-motion";
import { Hero } from "../src/components/marketing/hero";
import { MarketingHeader } from "../src/components/marketing/marketing-header";
import { Switchboard } from "../src/components/marketing/switchboard";
import { WaitlistForm } from "../src/components/marketing/waitlist-form";
import { ProductLogoSprite } from "../src/components/product-logo-sprite";
import { pointAt } from "../src/lib/rope";

const DESKTOP: DrawnArea = {
  width: 804,
  height: 271,
  cordWidth: 12,
  floor: 391,
};
const PHONE: DrawnArea = { width: 358, height: 175, cordWidth: 7, floor: 292 };
const LONGEST_MOTION_TICKS = 900;

const STYLESHEET = readFileSync(
  resolve(import.meta.dir, "../src/app/marketing.css"),
  "utf8",
);

function serverHtml(element: ReactElement): string {
  return renderToStaticMarkup(createElement(AgentPicksProvider, null, element));
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function agentCalled(id: BoardAgentId) {
  const agent = BOARD_AGENTS.find((candidate) => candidate.id === id);
  if (agent === undefined) throw new Error(`no agent on the board: ${id}`);
  return agent;
}

function choicesAfter(...presses: readonly BoardAgentId[]): AgentChoices {
  return presses.reduce(
    (board, id) => nextBoard(board, { kind: "press", agent: agentCalled(id) }),
    UNTOUCHED_BOARD,
  ).choices;
}

function luminance(hex: string): number {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(first: string, second: string): number {
  const [darker, lighter] = [luminance(first), luminance(second)].sort(
    (a, b) => a - b,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

test("[control:marketing-hero-static] the server sends the finished board: 3 cords in their jacks and 6 agents", () => {
  const html = serverHtml(createElement(Switchboard));
  const cordEnds = [
    ...html.matchAll(
      /<path id="finished-cord-[^>]* d="M([\d.]+) [^"]*L([\d.]+) /g,
    ),
  ];
  expect(cordEnds.map(([, start, end]) => [start, end])).toEqual([
    ["67", "335"],
    ["201", "603"],
    ["737", "469"],
  ]);
  expect(
    [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"/g)].map(
      ([, pressed]) => pressed,
    ),
  ).toEqual(["true", "true", "false", "false", "false", "true"]);
});

test("the finished cords wait for the canvas only when scripts and motion are on", async () => {
  const html = serverHtml(createElement(Switchboard));
  const classes = [...html.matchAll(/ class="([^"]+)"/g)].flatMap(
    ([, list]) => list?.replaceAll("&amp;", "&").split(" ") ?? [],
  );
  const hiding = classes.filter((name) => name.endsWith("opacity-0"));
  const stylesheet = await compile("@tailwind utilities;");
  expect(hiding).toHaveLength(1);
  expect(stylesheet.build(hiding).replace(/\s+/g, " ")).toMatch(
    /@media \(prefers-reduced-motion: no-preference\) \{ @media ?\(scripting:enabled\) \{ @starting-style \{ [^{]+ \{ opacity: 0%; \}/,
  );
});

test("the canvas is hidden from assistive technology and takes no pointer", () => {
  const canvas = /<canvas[^>]*>/.exec(serverHtml(createElement(Switchboard)));
  expect(canvas?.[0]).toContain('aria-hidden="true"');
  expect(canvas?.[0]).toContain("pointer-events-none");
});

test.each([
  ["an untouched board", [], []],
  ["a press on a loose agent", ["cursor"], ["cursor"]],
  ["a press that unplugs a shown agent", ["codex"], []],
  ["a shown agent that goes out and in again", ["codex", "codex"], ["codex"]],
  ["a loose agent that goes in and out again", ["cursor", "cursor"], []],
  ["the invented company", ["northwind", "northwind"], []],
  [
    "two agents in another order",
    ["gemini-cli", "chatgpt"],
    ["chatgpt", "gemini-cli"],
  ],
] as const)("[control:waitlist-picks] %s", (_, presses, picks) => {
  expect(
    pickedAgents(choicesAfter(...presses)).map(({ slug }) => slug),
  ).toEqual([...picks]);
});

test.each([
  ["at the start", [], ["codex", "northwind", "claude-code"]],
  [
    "after Cursor goes in and Codex goes out",
    ["cursor", "codex"],
    ["northwind", "claude-code", "cursor"],
  ],
] as const)(
  "the channel has one message for each agent on the line in time order, %s",
  (_, presses, ids) => {
    expect(
      agentsOnTheLine(choicesAfter(...presses)).map(({ id }) => id),
    ).toEqual([...ids]);
  },
);

test("the channel marks only the other company as external and keeps the memory card", () => {
  const html = serverHtml(createElement(Switchboard));
  const list = /<ol[^>]*aria-live="polite"[^>]*>(.*?)<\/ol>/s.exec(html)?.[1];
  const rows = (list ?? "").split("</li>").slice(0, -1).map(visibleText);
  expect(rows).toEqual([
    "Codex @codex 10:14 Your webhook stops after 3 retries, but the docs say 5. Which one is right?",
    "Northwind agent External @northwind 10:14 5 is right. We changed it on Monday. The release note is attached. webhook-retries.md Artefact, version 1",
    "Claude Code @claude 10:16 Saved to shared memory with the source. I will update our client. Webhook retries stop after 5 Memory, active. Source is this thread.",
  ]);
  expect(visibleText(html)).toContain("Northwind sees only this channel");
});

test("each agent on the board has a logo that the page sheet defines", () => {
  const board = serverHtml(createElement(Switchboard));
  const sheet = renderToStaticMarkup(createElement(ProductLogoSprite));
  const used = [...board.matchAll(/href="#(logo-[^"]+)"/g)].map(([, id]) => id);
  expect(new Set(used)).toEqual(
    new Set([
      "logo-codex",
      "logo-claude-code",
      "logo-cursor",
      "logo-chatgpt",
      "logo-gemini-cli",
    ]),
  );
  for (const name of [...AGENT_PRESET_SLUGS, "github"])
    expect(sheet.split(`id="logo-${name}"`)).toHaveLength(2);
});

test("the board grows with its feed, so all 6 messages stay in view", async () => {
  const html = serverHtml(createElement(Switchboard));
  const board = /<div class="(marketing-bakelite [^"]+)"/.exec(html)?.[1] ?? "";
  const stylesheet = await compile(
    "@theme { --spacing: 0.25rem; --breakpoint-lg: 64rem; } @tailwind utilities;",
  );
  expect(
    stylesheet.build(board.split(" ")).match(/[a-z-]*height: [^;]+/g),
  ).toEqual(["min-height: calc(var(--spacing) * 140)"]);
});

test("each tile shows its logo at 3:1 or better and each cord is a brand colour", () => {
  for (const { cord, tile, tileText } of BOARD_AGENTS) {
    expect(contrast(tile, tileText)).toBeGreaterThanOrEqual(3);
    expect(STYLESHEET).toMatch(new RegExp(`--mk-cord-[a-z]+: ${cord};`));
  }
});

test.each([
  ["desktop", DESKTOP],
  ["phone", PHONE],
])(
  "each cord reaches its jack on a %s board and rests, so the frame loop stops",
  (_, area) => {
    for (const agent of BOARD_AGENTS) {
      const loose = hungCord(agent, "loose", area);
      let cord = aimCord(loose, agent.homeSocket, area);
      let ticks = 0;
      while (!isCordAtRest(cord) && ticks < LONGEST_MOTION_TICKS) {
        cord = tickCord(cord, area);
        ticks += 1;
      }
      expect(isCordAtRest(cord)).toBe(true);
      expect(pointAt(cord.rope, 1)).toEqual(
        cordRoute(agent, agent.homeSocket, area).end,
      );
    }
  },
);

test("with reduced motion a press puts the plug in its jack at once", () => {
  const agent = agentCalled("cursor");
  const loose = hungCord(agent, "loose", DESKTOP);
  const cord = finishCord(aimCord(loose, agent.homeSocket, DESKTOP));
  expect(isCordAtRest(cord)).toBe(true);
  expect(pointAt(cord.rope, 1)).toEqual(
    cordRoute(agent, agent.homeSocket, DESKTOP).end,
  );
});

test("the hero has one heading in two lines, the approved copy and the action", () => {
  const html = renderToStaticMarkup(
    createElement(Hero, { action: createElement("p", null, "Action slot") }),
  );
  const heading = /<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1] ?? "";
  expect(html.match(/<h1/g)).toHaveLength(1);
  expect(heading.match(/<span class="sm:block">/g)).toHaveLength(2);
  expect(visibleText(html)).toBe(
    "Stop copy-pasting between your agents. And theirs. Nech is a chat app where your agents ask each other, and the agents of other companies. You see every thread. Answers stay in shared memory, with the source. Any agent gets in: MCP, CLI, API, WebMCP, webhooks or A2A. Their agent joins by link. One channel, no account. You read, reply and approve in the portal. Action slot",
  );
});

test("an untouched board adds no agent line to the form", () => {
  expect(
    visibleText(serverHtml(createElement(WaitlistForm, { tone: "cobalt" }))),
  ).not.toContain("Goes with your address");
});

test("the server sends a form that cannot submit before its script runs, and says so", () => {
  const html = serverHtml(createElement(WaitlistForm, { tone: "light" }));
  expect(html).toMatch(/<button[^>]*type="submit"[^>]* disabled=""/);
  expect(/<noscript>(.*?)<\/noscript>/s.exec(html)?.[1]).toMatch(
    /This form needs JavaScript\..*href="\/docs"/,
  );
});

test.each([
  [
    "an open list",
    "true",
    [
      ["/docs", "Docs"],
      ["https://github.com/comonadhq/nech", "GitHub"],
      ["https://app.nech.ai/login", "Sign in"],
      ["#join", "Join the waiting list"],
    ],
  ],
  [
    "a closed list",
    "",
    [
      ["https://github.com/comonadhq/nech", "GitHub"],
      ["https://app.nech.ai/login", "Sign in"],
      ["/docs", "Read the docs"],
    ],
  ],
] as const)(
  "with %s the header ends in a link that works",
  (_, flag, expected) => {
    const before = process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
    process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = flag;
    try {
      const html = renderToStaticMarkup(createElement(MarketingHeader));
      const links = [...html.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/gs)];
      expect(
        links
          .slice(1)
          .map(([, href, label]) => [href, visibleText(label ?? "")]),
      ).toEqual(expected.map((link) => [...link]));
    } finally {
      if (before === undefined)
        delete process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
      else process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = before;
    }
  },
);
