import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { PublicPageBody } from "../src/components/public-page-view";
import { pageText } from "./page-text";
import { SAMPLE_RECORD } from "./sample-record";
import { serverHtml } from "./server-html";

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
