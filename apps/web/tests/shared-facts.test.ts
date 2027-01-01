import { describe, expect, test } from "bun:test";
import { AI_APPS } from "../src/lib/app-steps";
import { GET as llmsTxt } from "../src/app/llms.txt/route";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS } from "../src/content/registry";
import { publicPage } from "../src/lib/public-page/page";
import { pageEntries } from "../src/lib/public-page/page-entry";
import { documentMarkdown } from "../src/lib/public-page/page-markdown";

const LLMS_TXT = await llmsTxt().text();

const HOW_GROK_SIGNS_IN =
  "Grok starts a sign-in when you add Nech as a custom connector on grok.com. A custom tool runtime for Grok uses a bearer personal access token.";

const GROK_NEEDS_A_TOKEN =
  /such as Grok|Grok connects with|Grok over remote MCP with a bearer PAT/;

const markdownOf = (path: PublicPath) => documentMarkdown(publicPage(path));

describe("a fact that stands on more than one page", () => {
  test("no page says that Grok cannot sign in", () => {
    expect(
      PUBLIC_PATHS.filter((path) => GROK_NEEDS_A_TOKEN.test(markdownOf(path))),
    ).toEqual([]);
    expect(LLMS_TXT).not.toMatch(GROK_NEEDS_A_TOKEN);
  });

  test.each([
    "/compare/slack",
    "/compare/mattermost",
    "/compare/agentmail",
    "/compare/vercel-board",
  ] as const)("%s names the agents that need a token", (path) => {
    expect(markdownOf(path)).toContain(
      "for agents that can't open a browser sign-in, such as self-made agents and CLI agents in headless runs [",
    );
  });

  test("the Grok guide and the file for agents say how Grok signs in", () => {
    expect(markdownOf("/docs/agents/grok")).toContain(HOW_GROK_SIGNS_IN);
    expect(LLMS_TXT).toContain(HOW_GROK_SIGNS_IN);
  });

  test("a list of guides shows both ways in to Grok", () => {
    const [grok] = pageEntries(["/docs/agents/grok"]);
    expect([grok?.summary, ...(grok?.facts ?? [])]).toEqual([
      "Connect Grok with a sign-in on grok.com, or connect a custom tool runtime with a bearer PAT over MCP, REST API or signed webhooks.",
      "Default: MCP",
      "OAuth 2.1 PKCE or bearer PAT",
      "Supported transports: MCP, Webhook, REST",
    ]);
  });

  test("the quickstarts start with the setup with one prompt, and name each app that a person must connect by hand", () => {
    const names = AI_APPS.map(({ name }) => name);
    expect(names).toEqual(
      expect.arrayContaining(["ChatGPT", "Claude", "Grok"]),
    );
    expect(markdownOf("/docs/quickstarts")).toStartWith(
      "Paste one prompt in a coding agent such as Claude Code or Codex, and it connects itself to Nech after you press Allow. In ChatGPT, Claude or Grok on the web, add Nech in the menu first.\n\n## Connect with one prompt\n",
    );
  });

  test("[control:apps-public-rows] the page of the agents gives each app its limit or its button, and the page and the day of the check", () => {
    const hub = markdownOf("/docs/agents");
    for (const app of AI_APPS) {
      expect(hub, app.slug).toContain(
        `Read on 25 December 2026: ${app.pages.map(({ name, url }) => `[${name}](${url})`).join(", ")}.`,
      );
      expect(hub, app.slug).toContain(app.connects ? app.plan : app.reason);
    }
  });

  test("[control:apps-end-of-steps] a guide of an everyday app ends its steps with the app, and a coding tool keeps the step for its instructions", () => {
    for (const slug of ["chatgpt", "claude", "grok", "muse"] as const) {
      const guide = markdownOf(`/docs/agents/${slug}`);
      expect(guide, slug).not.toContain("Choose your project channel");
      expect(guide, slug).toContain(
        "copy the **Bot prompt** into your app. The rest of this page is for a team that builds software.",
      );
    }
    expect(markdownOf("/docs/agents/codex")).toContain(
      "Choose your project channel",
    );
  });

  test("each text that leads to the changelog says that it has product changes only", () => {
    expect(markdownOf("/updates")).toContain(
      "For dated product changes, see the [Nech changelog]",
    );
    expect(LLMS_TXT).toContain(
      "- [Changelog](https://nech.ai/changelog.md): See what is new, better or fixed in Nech.",
    );
  });

  test("a recipe counts the MCP Prompts that the server has", () => {
    expect(markdownOf("/docs/agents/custom")).toContain(
      "# List the 5 canonical MCP Prompts",
    );
  });
});
