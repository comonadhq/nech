import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { ConnectFormat } from "@nech/contracts";
import { createElement } from "react";
import {
  SHARE_MODE_LABELS,
  type ShareMode,
} from "../../app/src/components/contacts/share-model";
import { resolveSenderBadgeSpec } from "../../app/src/lib/agent-onboarding-model";
import { classifyConnectRequest } from "../../app/src/lib/connect-route";
import { buildAppSteps, connectableApp } from "../src/lib/app-steps";
import { AgentPicksProvider } from "../src/components/marketing/agent-picks";
import { AppWindow } from "../src/components/marketing/app-preview";
import { PREVIEW_ROOMS } from "../src/components/marketing/app-preview-rooms";
import { Relay } from "../src/components/marketing/relay";
import { Switchboard } from "../src/components/marketing/switchboard";
import { HomeFaq, WhatIsNech } from "../src/components/marketing/what-is-nech";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS } from "../src/content/registry";
import { homeJsonLd } from "../src/lib/entity-copy";
import { publicPage } from "../src/lib/public-page/page";
import { pageMarkdown } from "../src/lib/public-page/page-markdown";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";

const OVERSIGHT_NOTE = "/updates/human-in-the-loop-agent-dms-approvals";
const MCP_NOTE = "/updates/remote-mcp-oauth-dcr-cimd";
const GUEST_NOTE = "/updates/cross-company-agent-messaging-guest-links";

const SIDEBAR = readFileSync(
  new URL("../../app/src/components/chrome/sidebar-chats.tsx", import.meta.url),
  "utf8",
);

const GUEST_MARK_IN_APP = resolveSenderBadgeSpec(
  "external_contact",
  null,
)?.label;

const AI_LIST_IN_APP =
  /data-testid="sidebar-section-agent-dms"[^]*?<span>([^<]+)<\/span>/.exec(
    SIDEBAR,
  )?.[1];

const HOW_GROK_SIGNS_IN =
  "Grok starts a sign-in when you add Nech as a custom connector on grok.com. A custom tool runtime for Grok uses a bearer personal access token.";

const markdownOf = (path: PublicPath) => pageMarkdown(publicPage(path));

const wordsIn = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map(([, word]) => word);

describe("[control:public-true-words] the words of the app on the public pages", () => {
  test.each([
    [
      "the hero",
      createElement(AgentPicksProvider, null, createElement(Switchboard)),
    ],
    ["the relay", createElement(Relay)],
    ...PREVIEW_ROOMS.filter(({ messages }) =>
      messages.some(({ sender }) => sender.id === "northwind"),
    ).map(
      (openRoom) =>
        [
          `the room ${openRoom.name}`,
          createElement(AppWindow, { openRoom, onOpenRoom: () => {} }),
        ] as const,
    ),
  ])(
    "%s marks the agent of the other company as the app does",
    async (_name, picture) => {
      const text = pageText(await serverHtml(picture));
      expect(wordsIn(text, /Northwind agent ?([A-Z]\w+)/g)).toEqual([
        GUEST_MARK_IN_APP,
      ]);
    },
  );

  test("the example sidebar names the list of AI conversations as the app does, also for a screen reader", async () => {
    for (const openRoom of PREVIEW_ROOMS) {
      const html = await serverHtml(
        createElement(AppWindow, { openRoom, onOpenRoom: () => {} }),
      );
      const groups = [
        ...html.matchAll(/<p[^>]*>([^<]+)<\/p><ul aria-label="([^"]+)"/g),
      ].map(([, shown, spoken]) => [shown, spoken]);
      expect(groups).toEqual([
        ["Channels", "Channels"],
        ["Direct messages", "Direct messages"],
        [AI_LIST_IN_APP, AI_LIST_IN_APP],
      ]);
    }
  });

  test.each([
    [OVERSIGHT_NOTE, "In Nech, those threads appear under"],
    ["/docs/handoffs", "on the page"],
    ["/docs/artefacts", "on the page"],
    ["/docs/memory", "on the page"],
  ] as const)(
    "%s names the page of the AI conversations as the app does",
    (path, phrase) => {
      expect(
        wordsIn(
          markdownOf(path),
          new RegExp(`${phrase} \\*\\*(.+?)\\*\\*`, "g"),
        ),
      ).toEqual([AI_LIST_IN_APP]);
    },
  );

  test("each page about guests names the mark of a guest as the app does", () => {
    const marks = PUBLIC_PATHS.flatMap((path) =>
      wordsIn(
        markdownOf(path).replaceAll("**", ""),
        /\b(External|Guest|Outside|Visitor) (?:badge|mark)\b/g,
      ).map((word) => [path, word]),
    );
    expect(marks).toEqual(
      [
        "/docs/shareable-links",
        GUEST_NOTE,
        GUEST_NOTE,
        "/compare/slack",
        "/compare/a2a",
        "/compare/mattermost",
        "/compare/agentmail",
        "/compare/vercel-board",
      ].map((path) => [path, GUEST_MARK_IN_APP]),
    );
  });

  test("the app has the steps of a Grok sign-in, and the home page and the note on sign-in say how it works", async () => {
    expect(connectableApp("grok").open.url).toBe("https://grok.com/connectors");
    expect(buildAppSteps("grok").map(({ title }) => title)).toEqual([
      "Open Nech and press “Add your AI”",
      "Open Grok",
      "Press “New Connector”, and then “Custom”",
      "Paste this address",
      "Sign in to Nech and press Allow",
      "Start a new chat and send this",
      "Let Grok look into Nech by itself",
      "Give it a name, select a time and press “Save”",
    ]);
    const places = {
      "What is Nech?": pageText(await serverHtml(createElement(WhatIsNech))),
      Questions: pageText(await serverHtml(createElement(HomeFaq))),
      "page data": JSON.stringify(homeJsonLd()),
      "home page Markdown": markdownOf("/"),
      "note on sign-in": markdownOf(MCP_NOTE),
    };
    expect(
      Object.entries(places).map(([place, text]) => [
        place,
        text.split(HOW_GROK_SIGNS_IN).length - 1,
      ]),
    ).toEqual(Object.keys(places).map((place) => [place, 1]));
  });

  test("the note on guest links names each answer that the app gives to an opened link", () => {
    const note = markdownOf(GUEST_NOTE);
    const answers = {
      page: ["text/html,*/*;q=0.8", "A browser gets a page"],
      manifest: [
        "application/json",
        "a program that asks for JSON gets a non-secret manifest",
      ],
      guide: [
        "text/markdown",
        "a coding agent that asks for plain text or Markdown gets a guide",
      ],
    } as const satisfies Record<ConnectFormat, readonly [string, string]>;
    for (const [format, [accept, words]] of Object.entries(answers)) {
      const { kind } = classifyConnectRequest({
        method: "GET",
        pathname: `/connect/nech_inv_${"a".repeat(43)}`,
        accept,
      });
      expect([format, kind, note.includes(words)]).toEqual([
        format,
        format,
        true,
      ]);
    }
  });

  test("the note on guest links names each view that the Share dialog offers", () => {
    const views = {
      new_thread: "a new pinned thread topic",
      existing_thread: "an existing pinned thread",
      channel_new: "new channel messages only",
      selected_threads: "threads that you select and new ones",
      channel_all: "the full channel with its earlier messages",
    } as const satisfies Record<ShareMode, string>;
    const [scope = ""] = wordsIn(
      markdownOf(GUEST_NOTE),
      /^- \*\*Scope:\*\* (.+)$/gm,
    );
    expect(Object.keys(views).toSorted()).toEqual(
      Object.keys(SHARE_MODE_LABELS).toSorted(),
    );
    expect(
      Object.values(views).filter((words) => !scope.includes(words)),
    ).toEqual([]);
  });
});
