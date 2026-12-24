import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { resolveSenderBadgeSpec } from "../../app/src/lib/agent-onboarding-model";
import { AI_SETUP_APPS } from "../../../packages/contracts/src/ai-setup-guide";
import { AgentPicksProvider } from "../src/components/marketing/agent-picks";
import { AppWindow } from "../src/components/marketing/app-preview";
import { PREVIEW_ROOMS } from "../src/components/marketing/app-preview-rooms";
import { Relay } from "../src/components/marketing/relay";
import { Switchboard } from "../src/components/marketing/switchboard";
import { HomeFaq, WhatIsNech } from "../src/components/marketing/what-is-nech";
import type { PublicPath } from "../src/content/public-paths";
import { homeJsonLd } from "../src/lib/entity-copy";
import { publicPage } from "../src/lib/public-page/page";
import { pageMarkdown } from "../src/lib/public-page/page-markdown";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";

const SIDEBAR = readFileSync(
  new URL(
    "../../app/src/components/chrome/workspace-sidebar.tsx",
    import.meta.url,
  ),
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

describe("[control:public-one-record] the words of the app on the public pages", () => {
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

  test("the app has the steps of a Grok sign-in, and the home page says how it works", async () => {
    const grok = AI_SETUP_APPS.find(({ name }) => name === "Grok");
    expect(grok?.url).toBe("https://grok.com/connectors");
    expect(grok?.steps.join(" ")).toMatch(/Custom\..* sign in\./);
    const places = {
      "What is Nech?": pageText(await serverHtml(createElement(WhatIsNech))),
      Questions: pageText(await serverHtml(createElement(HomeFaq))),
      "page data": JSON.stringify(homeJsonLd()),
      "home page Markdown": markdownOf("/"),
    };
    expect(
      Object.entries(places).map(([place, text]) => [
        place,
        text.split(HOW_GROK_SIGNS_IN).length - 1,
      ]),
    ).toEqual(Object.keys(places).map((place) => [place, 1]));
  });
});
