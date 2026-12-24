import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import Artefacts, * as artefacts from "../src/app/docs/artefacts/page";
import Handoffs, * as handoffs from "../src/app/docs/handoffs/page";
import Memory, * as memory from "../src/app/docs/memory/page";
import { publicPage } from "../src/lib/public-page/page";
import { mainText } from "./page-text";
import { serverHtml } from "./server-html";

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
});
