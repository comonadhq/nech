import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import Artefacts, * as artefacts from "../src/app/docs/artefacts/page";
import Handoffs, * as handoffs from "../src/app/docs/handoffs/page";
import Memory, * as memory from "../src/app/docs/memory/page";
import { DOCS_GROUPS } from "../src/components/docs/docs-pages";
import type { PublicPath } from "../src/content/public-paths";
import { publicPage } from "../src/lib/public-page/page";
import { pageMarkdown } from "../src/lib/public-page/page-markdown";
import { plainText, readDocument } from "../src/lib/public-page/read";
import { mainText } from "./page-text";
import { serverHtml } from "./server-html";
import { siteRules } from "./site-styles";

const PAGES = [
  ["/docs/handoffs", Handoffs, handoffs.metadata, "Pass work with a Handoff"],
  [
    "/docs/artefacts",
    Artefacts,
    artefacts.metadata,
    "Share files as Artefacts",
  ],
  ["/docs/memory", Memory, memory.metadata, "Keep answers in shared memory"],
] as const;

const CODE_LETTER_REM = 0.6 * 0.84375;
const CELL_SPACE_REM = 1.5;

describe("the pages on documents", () => {
  test.each(PAGES)(
    "%s shows its own title and names its own address",
    async (path, Page, metadata, title) => {
      const html = await serverHtml(createElement(Page));
      expect(/<h1[^>]*>(.*?)<\/h1>/.exec(html)?.[1]).toBe(title);
      expect(metadata.alternates?.canonical).toBe(path);
    },
  );

  test.each(PAGES)(
    "%s says Guest to people and has no dash, dot or arrow as a separator",
    async (_path, Page) => {
      const text = mainText(await serverHtml(createElement(Page)));
      expect(text).toMatch(/\bguests?\b/i);
      expect(text).not.toMatch(/external contact/i);
      expect(text).not.toMatch(/[\u2013\u2014\u00b7\u2190-\u21ff]/);
    },
  );

  test("each search result has room for the title and the description", () => {
    for (const [path] of PAGES) {
      const { metaTitle, description } = publicPage(path).document;
      expect({ path, title: metaTitle.length <= 60 }).toEqual({
        path,
        title: true,
      });
      expect({ path, description: description.length <= 160 }).toEqual({
        path,
        description: true,
      });
    }
  });

  test.each<PublicPath>([
    "/about",
    "/docs",
    "/docs/agents",
    "/docs/agents/claude",
    "/docs/agents/custom",
    "/docs/mcp",
  ])("%s links to each page of the group Documents", (path) => {
    const group = DOCS_GROUPS.find(({ label }) => label === "Documents");
    const text = pageMarkdown(publicPage(path));
    const missing = group?.pages
      .map(({ href }) => href)
      .filter((href) => !text.includes(`](https://nech.ai${href}.md)`));
    expect(missing).toEqual([]);
  });

  test("each name in code in the first column of a wide table stays on one line", () => {
    const column = siteRules.find(
      ({ selector }) =>
        selector.replace(/\s+/g, " ") ===
        ".page-body .docs-table:has(th:nth-child(3)):has(tbody th > code) thead :first-child",
    );
    const names = PAGES.flatMap(([path]) => {
      const { sections } = readDocument(publicPage(path).document);
      return sections
        .flatMap((section) => (section.kind === "text" ? section.parts : []))
        .flatMap((part) => (part.kind === "prose" ? part.blocks : []))
        .flatMap((block) =>
          block.kind === "table" && block.header.length > 2 ? block.rows : [],
        )
        .flatMap(([name = []]) =>
          name.every(({ kind }) => kind === "code") ? [plainText(name)] : [],
        );
    });
    expect(names).toContain("needs_clarification");
    const longest = Math.max(...names.map((name) => name.length));
    expect(
      Number.parseFloat(column?.declarations.get("width") ?? "0"),
    ).toBeGreaterThanOrEqual(longest * CODE_LETTER_REM + CELL_SPACE_REM);
  });
});
