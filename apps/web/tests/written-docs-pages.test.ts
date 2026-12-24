import { expect, test } from "bun:test";
import { createElement, type ComponentType } from "react";
import Home from "../src/app/(marketing)/page";
import About from "../src/app/about/page";
import AgentsHub from "../src/app/docs/agents/page";
import Quickstarts from "../src/app/docs/quickstarts/page";
import { PublicPageView } from "../src/components/public-page-view";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import {
  AGENT_GUIDE_CATEGORIES,
  formatCategoryLabel,
  listAgentGuides,
} from "../src/lib/agent-guides";
import { publicPage } from "../src/lib/public-page/page";
import { pageEntries } from "../src/lib/public-page/page-entry";
import { pageMarkdown } from "../src/lib/public-page/page-markdown";
import { mainText, pageText } from "./page-text";
import { serverHtml } from "./server-html";
import { siteRules } from "./site-styles";

test("the company data for search engines has the support address", async () => {
  expect(await serverHtml(createElement(Home))).toContain(
    '"email":"support@nech.ai"',
  );
});

test("the about page names the person who writes the notes in the section on who operates Nech", async () => {
  const html = await serverHtml(createElement(About));
  const [section = ""] = html
    .split('<h2 id="who-operates-nech">')
    .slice(1)
    .map((rest) => rest.split("</section>")[0]);
  expect(section).toContain(
    "<p>Alex Vakhitov, founder of Nech, writes the update notes.</p>",
  );
});

test("the quickstarts open with the prompt that connects an AI, the same as the agent guides", async () => {
  const quickstarts = await serverHtml(createElement(Quickstarts));
  const promptIn = (html: string) =>
    /<h2 [^>]*><a [^>]*>Connect with one prompt<\/a><\/h2><p>[^<]+<\/p>.*?<pre[^>]*>(.*?)<\/pre>/s.exec(
      html,
    )?.[1] ?? "no prompt";
  const [, beforeSections = "", firstSection = ""] =
    /class="page-body">(.*?)<section>(.*?)<\/section>/s.exec(quickstarts) ?? [];
  expect(pageText(beforeSections)).toBe("");
  expect(pageText(promptIn(firstSection))).toContain("https://nech.ai/start");
  expect(promptIn(await serverHtml(createElement(AgentsHub)))).toBe(
    promptIn(firstSection),
  );
});

test.each([
  ["the personal address of the owner", "@comonad.co.uk"],
  ["a team that no page explains", "Nech team"],
  ["a team as the writer of the notes", "team building Nech"],
])("no public page shows %s", async (_name, text) => {
  const pages = await Promise.all(
    PUBLIC_PATHS.map(async (path) => {
      const html = await serverHtml(
        path === "/"
          ? createElement(Home)
          : createElement(PublicPageView, publicPage(path)),
      );
      return html.includes(text) ||
        pageMarkdown(publicPage(path)).includes(text)
        ? [path]
        : [];
    }),
  );
  expect(pages.flat()).toEqual([]);
});

test("each page except the home page and the notes says in its lead what it is", async () => {
  const pages = PUBLIC_PATHS.filter(
    (path) => !["home", "post"].includes(publicDocument(path).family),
  );
  const leads = await Promise.all(
    pages.map(async (path) => {
      const html = await serverHtml(
        createElement(PublicPageView, publicPage(path)),
      );
      return html.includes('<p class="docs-lead">') ? [] : [path];
    }),
  );
  expect(leads.flat()).toEqual([]);
});

test.each<[string, ComponentType]>([
  ["the about page", About],
  ["the quickstarts page", Quickstarts],
])(
  "%s says that a person signs in to Grok, and that only a tool runtime needs a token",
  async (_name, Page) => {
    const text = mainText(await serverHtml(createElement(Page)));
    expect(text).toContain(
      "Grok starts a sign-in when you add Nech as a custom connector on grok.com. A custom tool runtime for Grok uses a bearer personal access token.",
    );
    expect(text).not.toContain("Grok connects with");
  },
);

test("the agents page lists each agent one time, below the title of its group", async () => {
  const html = await serverHtml(createElement(AgentsHub));
  const groups = html
    .split("<section>")
    .slice(1)
    .map((section) => ({
      title: pageText(/<h2[^>]*>(.*?)<\/h2>/s.exec(section)?.[1] ?? ""),
      guides: [
        ...section.matchAll(/<a href="([^"]+)" class="docs-row-link">/g),
      ].map(([, href]) => href),
    }))
    .filter(({ guides }) => guides.length > 0);
  expect(groups).toEqual(
    AGENT_GUIDE_CATEGORIES.map((category) => ({
      title: formatCategoryLabel(category),
      guides: listAgentGuides(category).map(({ href }) => href),
    })),
  );
});

const widestStyleOf = (selector: string, property: string) =>
  siteRules
    .filter((rule) => rule.selector === selector)
    .map(({ context, declarations }) => ({
      from: context.find((part) => part.startsWith("@media")),
      value: declarations.get(property),
    }))
    .findLast(({ value }) => value !== undefined);

test.each([
  ["line", "border-bottom", ".docs-row"],
  ["space", "padding-block", ".docs-row"],
  ["columns", "grid-template-columns", ".docs-directory-plain > .docs-row"],
])(
  "a list of names has the same %s as a list of pages",
  (_name, property, pageRow) => {
    const style = widestStyleOf(pageRow, property);
    expect(style).toBeDefined();
    expect(widestStyleOf(".page-rows > div", property)).toEqual(style);
  },
);

test("the facts of a page in a list add no space below its row", () => {
  expect(
    widestStyleOf(".docs-row-detail > .docs-facts", "margin-bottom"),
  ).toEqual({ from: undefined, value: "0" });
});

test("a guide in a list shows how it connects, and leaves its group to the title above the list", () => {
  const [claude] = pageEntries(["/docs/agents/claude"]);
  expect(claude?.facts).toEqual([
    "Default: MCP",
    "OAuth 2.1 PKCE",
    "Supported transports: MCP",
  ]);
});
