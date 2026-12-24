import { describe, expect, test } from "bun:test";
import {
  AGENT_PRESET_SLUGS,
  resolveHarnessIconId,
  type AgentPresetSlug,
} from "@nech/contracts";
import { createElement } from "react";
import { wordsDigest } from "../../../tooling/page-dates";
import {
  PublicPageBody,
  PublicPageView,
} from "../src/components/public-page-view";
import type { PublicDocument } from "../src/content/public-document";
import type { PublicPath } from "../src/content/public-paths";
import { publicDocument } from "../src/content/registry";
import { publicPage } from "../src/lib/public-page/page";
import { pageEntries } from "../src/lib/public-page/page-entry";
import { documentMarkdown } from "../src/lib/public-page/page-markdown";
import { serverHtml } from "./server-html";

const GUIDE_NAMES = {
  claude: ["Claude", "Connect Claude to Nech"],
  "claude-code": ["Claude Code", "Connect Claude Code to Nech"],
  codex: ["Codex", "Connect Codex to Nech"],
  muse: ["Meta Muse", "Connect Meta Muse to Nech"],
  "muse-code": ["Muse Code", "Connect Muse Code to Nech"],
  cursor: ["Cursor", "Connect Cursor to Nech"],
  "gemini-cli": ["Gemini CLI", "Connect Gemini CLI to Nech"],
  chatgpt: ["ChatGPT", "Connect ChatGPT to Nech"],
  grok: ["Grok", "Connect Grok to Nech"],
  custom: ["Self-made", "Connect your own agent to Nech"],
} as const satisfies Record<AgentPresetSlug, readonly [string, string]>;

const GUIDE_PATHS = AGENT_PRESET_SLUGS.map(
  (slug) => `/docs/agents/${slug}` as const,
);

const LIST_OF_GUIDES: PublicDocument = {
  family: "docs",
  label: "Sample",
  title: "Sample",
  metaTitle: "Sample | Nech",
  description: "A record for the tests.",
  blocks: [{ kind: "pages", look: "rows", paths: GUIDE_PATHS }],
};

const viewHtml = (path: PublicPath) =>
  serverHtml(createElement(PublicPageView, publicPage(path)));

describe("[control:public-one-record] the name of a guide", () => {
  test.each(AGENT_PRESET_SLUGS)(
    "the %s guide shows the logo of its agent one time before its title",
    async (slug) => {
      const html = await viewHtml(`/docs/agents/${slug}`);
      const head = html.slice(
        html.indexOf('<div class="page-head">'),
        html.indexOf("<h1"),
      );
      expect(head.match(/data-harness-icon="[^"]+"/g)).toEqual([
        `data-harness-icon="${resolveHarnessIconId(slug)}"`,
      ]);
    },
  );

  test("a docs page that is no guide has no logo before its title", async () => {
    const html = await viewHtml("/docs/security");
    expect(html.slice(0, html.indexOf("<h1"))).not.toContain(
      "data-harness-icon",
    );
  });

  test.each(AGENT_PRESET_SLUGS)(
    "the title of the %s guide names the task",
    (slug) => {
      const { label, title } = publicDocument(`/docs/agents/${slug}`);
      expect([label, title]).toEqual([...GUIDE_NAMES[slug]]);
    },
  );

  test("a list of guides names each agent, as a page and as Markdown", async () => {
    const names = AGENT_PRESET_SLUGS.map((slug) => GUIDE_NAMES[slug][0]);
    const html = await serverHtml(
      createElement(PublicPageBody, { document: LIST_OF_GUIDES }),
    );
    const markdown = documentMarkdown({
      path: "/docs/agents",
      document: LIST_OF_GUIDES,
    });
    expect({
      page: [...html.matchAll(/class="docs-row-link">([^<]+)</g)].map(
        ([, name]) => name,
      ),
      markdown: [...markdown.matchAll(/^- \[([^\]]+)\]/gm)].map(
        ([, name]) => name,
      ),
    }).toEqual({ page: names, markdown: names });
  });

  test("the date of a list of guides comes from the names that the list shows", () => {
    const shown = pageEntries(GUIDE_PATHS).flatMap(
      ({ name, summary, facts }) => [name, summary, ...facts],
    );
    expect(wordsDigest(LIST_OF_GUIDES)).toBe(
      wordsDigest({
        ...LIST_OF_GUIDES,
        blocks: [
          { kind: "code", label: "", language: "text", code: shown.join("\n") },
        ],
      }),
    );
  });
});

describe("[control:public-one-record] the text of a guide", () => {
  test("a guide links only an address that a reader can open", async () => {
    const outside = await Promise.all(
      GUIDE_PATHS.map(async (path) => {
        const html = await serverHtml(
          createElement(PublicPageBody, { document: publicDocument(path) }),
        );
        return [...html.matchAll(/href="(http[^"]+)"/g)].map(
          ([, href]) => href,
        );
      }),
    );
    expect(new Set(outside.flat())).toEqual(
      new Set(["https://chatgpt.com/plugins", "https://grok.com/connectors"]),
    );
  });
});
