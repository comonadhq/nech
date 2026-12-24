import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { PublicPageBody } from "../src/components/public-page-view";
import { pageText } from "./page-text";
import { SAMPLE_RECORD } from "./sample-record";
import { serverHtml } from "./server-html";
import { siteRules } from "./site-styles";

const textsOf = (html: string, item: RegExp) =>
  [...html.matchAll(item)].map(([, text = ""]) => pageText(text));

describe("tables of a record", () => {
  test.each([
    {
      name: "a comparison",
      markdown: "| Topic | Nech | Other |\n|---|---|---|\n| Sign-in | A | B |",
      columns: ["Topic", "Nech", "Other"],
      rows: ["Sign-in"],
      labels: ["Nech", "Other"],
    },
    {
      name: "a table with an empty corner",
      markdown:
        "| | One | Two |\n|---|---|---|\n| `id` | A | B |\n| Host | C | D |",
      columns: ["One", "Two"],
      rows: ["id", "Host"],
      labels: ["One", "Two", "One", "Two"],
    },
  ])(
    "$name names each column and each row for a screen reader, and each cell on a phone",
    async ({ markdown, columns, rows, labels }) => {
      const html = await serverHtml(
        createElement(PublicPageBody, {
          document: { ...SAMPLE_RECORD, blocks: [{ kind: "prose", markdown }] },
        }),
      );
      expect(textsOf(html, /<th scope="col">(.*?)<\/th>/gs)).toEqual([
        ...columns,
      ]);
      expect(textsOf(html, /<th scope="row">(.*?)<\/th>/gs)).toEqual([...rows]);
      expect(textsOf(html, /<td data-label="([^"]*)">/g)).toEqual([...labels]);
    },
  );
});

describe("pages that list other pages", () => {
  test("a long title of a note or a comparison has the full width of its row", () => {
    const columnsOf = (selector: string) =>
      siteRules
        .filter((rule) => rule.selector === selector)
        .map(({ declarations }) => declarations.get("grid-template-columns"))
        .at(-1);
    expect(columnsOf(".docs-directory-plain > .docs-row")).toBe(
      "minmax(0, 16rem) minmax(0, 1fr)",
    );
    expect(
      columnsOf(
        ".page-body .docs-directory-plain:has(.docs-facts) > .docs-row",
      ),
    ).toBe("minmax(0, 1fr)");
  });
});
