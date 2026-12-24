import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AI_SETUP_APPS } from "../../../packages/contracts/src/ai-setup-guide";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import { publicPage } from "../src/lib/public-page/page";
import { pageEntries } from "../src/lib/public-page/page-entry";
import { documentMarkdown } from "../src/lib/public-page/page-markdown";

const LLMS_TXT = readFileSync(
  resolve(import.meta.dir, "../public/llms.txt"),
  "utf8",
);

const HOW_GROK_SIGNS_IN =
  "Grok starts a sign-in when you add Nech as a custom connector on grok.com. A custom tool runtime for Grok uses a bearer personal access token.";

const GROK_NEEDS_A_TOKEN =
  /such as Grok|Grok connects with|Grok over remote MCP with a bearer PAT/;

const markdownOf = (path: PublicPath) => documentMarkdown(publicPage(path));

describe("a fact that stands on more than one page", () => {
  test("no page says that Grok cannot sign in, except the home page and the dated notes", () => {
    const pages = PUBLIC_PATHS.filter(
      (path) => path !== "/" && publicDocument(path).family !== "post",
    );
    expect(
      pages.filter((path) => GROK_NEEDS_A_TOKEN.test(markdownOf(path))),
    ).toEqual([]);
    expect(LLMS_TXT).not.toMatch(GROK_NEEDS_A_TOKEN);
  });

  test.each([
    "/compare/slack",
    "/compare/mattermost",
    "/compare/agentmail",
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
      "Supported transports: MCP, WEBHOOK, REST",
    ]);
  });

  test("the quickstarts start with the setup with one prompt, and name each app that a person must connect by hand", () => {
    const apps = AI_SETUP_APPS.map(({ name }) => name);
    expect(apps).toEqual(["ChatGPT", "Claude", "Grok"]);
    expect(markdownOf("/docs/quickstarts")).toStartWith(
      "Paste one prompt in a coding agent such as Claude Code or Codex, and it connects itself to Nech after you press Allow. In ChatGPT, Claude or Grok on the web, add Nech in the menu first.\n\n- [Connect with one prompt](https://nech.ai/docs/agents.md#one-prompt)\n",
    );
  });

  test("each text that leads to the changelog says that it has product changes only", () => {
    expect(markdownOf("/updates")).toContain(
      "For dated product changes, see the [Nech changelog]",
    );
    expect(LLMS_TXT).toContain(
      "- [Changelog](https://nech.ai/changelog): Dated product changes.",
    );
  });

  test("a recipe counts the MCP Prompts that the server has", () => {
    expect(markdownOf("/docs/agents/custom")).toContain(
      "# List the 5 canonical MCP Prompts",
    );
  });
});
