import { describe, expect, test } from "bun:test";
import {
  collectRenderedMentionIds,
  DEFAULT_WORKSPACE_ORIGINS,
  formatSmartLinkLabel,
  parseRichMessageBlocks,
  parseRichText,
  resolveRichLink,
  scanInlineMentions,
  shortenUrlLabel,
  toPlainMessagePreview,
  WORKFLOW_STATUS_TAGS,
  type RichBlock,
  type RichInline,
  type RichMentionAtom,
  type RichTextDocument,
  type RichTextPolicy,
} from "../src/index";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";

function workspacePolicy(
  overrides: Partial<
    Extract<RichTextPolicy, { allowInternalWorkspaceLinks: true }>
  > = {},
): Extract<RichTextPolicy, { allowInternalWorkspaceLinks: true }> {
  return {
    allowInternalWorkspaceLinks: true,
    workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
    workspaceSlug: "alex",
    accessibleChannelSlugs: new Set(["general", "nech"]),
    mentions: [],
    ...overrides,
  };
}

function guestPolicy(
  overrides: Partial<
    Extract<RichTextPolicy, { allowInternalWorkspaceLinks: false }>
  > = {},
): Extract<RichTextPolicy, { allowInternalWorkspaceLinks: false }> {
  return {
    allowInternalWorkspaceLinks: false,
    workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
    ...overrides,
  };
}

function collectInlines(blocks: readonly RichBlock[]): RichInline[] {
  const out: RichInline[] = [];
  const walkInline = (nodes: readonly RichInline[]): void => {
    for (const node of nodes) {
      out.push(node);
      if (
        node.kind === "strong" ||
        node.kind === "emphasis" ||
        node.kind === "strikethrough"
      ) {
        walkInline(node.children);
      }
    }
  };
  const walkBlocks = (list: readonly RichBlock[]): void => {
    for (const block of list) {
      switch (block.kind) {
        case "paragraph":
        case "heading":
          walkInline(block.children);
          break;
        case "quote":
          walkBlocks(block.blocks);
          break;
        case "list":
          for (const item of block.items) walkBlocks(item);
          break;
        case "table":
          for (const cell of block.header) walkInline(cell);
          for (const row of block.rows) {
            for (const cell of row) walkInline(cell);
          }
          break;
        case "code_block":
        case "rule":
          break;
        default: {
          const unhandled: never = block;
          return unhandled;
        }
      }
    }
  };
  walkBlocks(blocks);
  return out;
}

function visibleTextOf(doc: RichTextDocument): string {
  const inlineText = (nodes: readonly RichInline[]): string =>
    nodes
      .map((node) => {
        switch (node.kind) {
          case "text":
          case "code":
          case "channel_link":
            return node.text;
          case "mention":
            return node.label;
          case "status":
            return `[${node.tag}]`;
          case "strong":
          case "emphasis":
          case "strikethrough":
            return inlineText(node.children);
          case "external_link":
          case "workspace_link":
            return inlineText(node.children);
          default: {
            const unhandled: never = node;
            return unhandled;
          }
        }
      })
      .join("");
  const blockText = (blocks: readonly RichBlock[]): string =>
    blocks
      .map((block) => {
        switch (block.kind) {
          case "paragraph":
          case "heading":
            return inlineText(block.children);
          case "code_block":
            return `${block.info ?? ""}\n${block.text}`;
          case "quote":
            return blockText(block.blocks);
          case "list":
            return block.items.map(blockText).join("\n");
          case "table":
            return [
              block.header.map(inlineText).join(" | "),
              ...block.rows.map((row) => row.map(inlineText).join(" | ")),
            ].join("\n");
          case "rule":
            return "---";
          default: {
            const unhandled: never = block;
            return unhandled;
          }
        }
      })
      .join("\n");
  return blockText(doc.blocks);
}

describe("rich text parser and link policy", () => {
  test("[control:rich-text-grammar] parses Markdown blocks, preserved line breaks, lossless tables and fences, raw HTML as text, and leading workflow status tags", () => {
    const markdown = [
      "[START] Release update",
      "Line two stays broken",
      "",
      "## Summary",
      "",
      "Use **bold**, *italic*, ~~old~~, `code <script>`, and <b>raw html</b>.",
      "",
      "> Quoted line",
      ">",
      "> Second quote paragraph",
      "",
      "- Bullet one",
      "  - Nested bullet",
      "- Bullet two",
      "",
      "2. Numbered start",
      "3. Numbered next",
      "",
      "| Col A | Col B |",
      "| :--- | ---: |",
      "| val 1 | val 2 | overflow 3 |",
      "",
      "```ts title=keep-visible",
      "const x = 1;",
      "```",
      "",
      "---",
    ].join("\n");

    const doc = parseRichText({ text: markdown, policy: workspacePolicy() });
    expect(doc.mode).toBe("rich");
    expect(doc.blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "heading",
      "paragraph",
      "quote",
      "list",
      "list",
      "table",
      "code_block",
      "rule",
    ]);

    const first = doc.blocks[0];
    expect(first).toEqual({
      kind: "paragraph",
      children: [
        { kind: "status", tag: "START" },
        { kind: "text", text: " Release update\nLine two stays broken" },
      ],
    });

    const heading = doc.blocks[1];
    expect(heading).toEqual({
      kind: "heading",
      level: 2,
      children: [{ kind: "text", text: "Summary" }],
    });

    const formatted = doc.blocks[2];
    expect(formatted).toEqual({
      kind: "paragraph",
      children: [
        { kind: "text", text: "Use " },
        { kind: "strong", children: [{ kind: "text", text: "bold" }] },
        { kind: "text", text: ", " },
        { kind: "emphasis", children: [{ kind: "text", text: "italic" }] },
        { kind: "text", text: ", " },
        { kind: "strikethrough", children: [{ kind: "text", text: "old" }] },
        { kind: "text", text: ", " },
        { kind: "code", text: "code <script>" },
        { kind: "text", text: ", and <b>raw html</b>." },
      ],
    });

    const unordered = doc.blocks[4];
    expect(unordered?.kind).toBe("list");
    if (unordered?.kind === "list") {
      expect(unordered.start).toBeNull();
      expect(unordered.items).toHaveLength(2);
      expect(unordered.items[0]?.[1]?.kind).toBe("list");
    }

    const ordered = doc.blocks[5];
    expect(ordered?.kind).toBe("list");
    if (ordered?.kind === "list") {
      expect(ordered.start).toBe(2);
      expect(ordered.items).toHaveLength(2);
    }

    const table = doc.blocks[6];
    expect(table).toEqual({
      kind: "table",
      align: ["left", "right"],
      header: [
        [{ kind: "text", text: "Col A" }],
        [{ kind: "text", text: "Col B" }],
      ],
      rows: [
        [
          [{ kind: "text", text: "val 1" }],
          [{ kind: "text", text: "val 2 | overflow 3" }],
        ],
      ],
    });

    const fence = doc.blocks[7];
    expect(fence).toEqual({
      kind: "code_block",
      language: "ts",
      info: "ts title=keep-visible",
      text: "const x = 1;",
    });

    for (const tag of WORKFLOW_STATUS_TAGS) {
      const tagged = parseRichText({
        text: `[${tag}] body`,
        policy: workspacePolicy(),
      });
      expect(tagged.blocks[0]).toEqual({
        kind: "paragraph",
        children: [
          { kind: "status", tag },
          { kind: "text", text: " body" },
        ],
      });
    }

    const boldStatus = parseRichText({
      text: "**[DONE]** shipped",
      policy: workspacePolicy(),
    });
    expect(boldStatus.blocks[0]).toEqual({
      kind: "paragraph",
      children: [
        { kind: "strong", children: [{ kind: "status", tag: "DONE" }] },
        { kind: "text", text: " shipped" },
      ],
    });

    const nestedMarkStatus = parseRichText({
      text: "**__[DONE]__** shipped",
      policy: workspacePolicy(),
    });
    expect(nestedMarkStatus.blocks[0]).toEqual({
      kind: "paragraph",
      children: [
        {
          kind: "strong",
          children: [
            { kind: "strong", children: [{ kind: "status", tag: "DONE" }] },
          ],
        },
        { kind: "text", text: " shipped" },
      ],
    });
    expect(
      collectInlines(
        parseRichText({
          text: "**__[DONE]__ shipped",
          policy: workspacePolicy(),
        }).blocks,
      ).filter((n) => n.kind === "status"),
    ).toEqual([]);

    const linkPr = parseRichText({
      text: "[PR](https://github.com/comonadhq/nech/pull/60) ready",
      policy: workspacePolicy(),
    });
    expect(linkPr.blocks[0]).toEqual({
      kind: "paragraph",
      children: [
        {
          kind: "external_link",
          href: "https://github.com/comonadhq/nech/pull/60",
          children: [{ kind: "text", text: "PR" }],
        },
        { kind: "text", text: " ready" },
      ],
    });

    const standaloneStatus = parseRichText({
      text: "[PLAN]\nDetails below",
      policy: workspacePolicy(),
    });
    expect(standaloneStatus.blocks[0]).toEqual({
      kind: "paragraph",
      children: [
        { kind: "status", tag: "PLAN" },
        { kind: "text", text: "\nDetails below" },
      ],
    });

    const leadingWhitespaceBlocks = parseRichMessageBlocks([
      { text: "   \n  ", policy: workspacePolicy() },
      { text: "[START] Second block", policy: workspacePolicy() },
    ]);
    expect(leadingWhitespaceBlocks[1]?.blocks[0]).toEqual({
      kind: "paragraph",
      children: [
        { kind: "status", tag: "START" },
        { kind: "text", text: " Second block" },
      ],
    });

    const emptyHeadingThenBadge = parseRichMessageBlocks([
      { text: "#", policy: workspacePolicy() },
      { text: "**__[DONE]__** shipped", policy: workspacePolicy() },
    ]);
    expect(
      collectInlines(emptyHeadingThenBadge[1]?.blocks ?? []).filter(
        (n) => n.kind === "status",
      ),
    ).toEqual([{ kind: "status", tag: "DONE" }]);

    for (const leadingPrefix of ["---", "1.", "-", "|  |  |\n| --- | --- |"]) {
      const prefixThenBadge = parseRichMessageBlocks([
        { text: leadingPrefix, policy: workspacePolicy() },
        { text: "[DONE] ok", policy: workspacePolicy() },
      ]);
      expect(
        collectInlines(prefixThenBadge[1]?.blocks ?? []).filter(
          (n) => n.kind === "status",
        ),
      ).toEqual([]);
    }

    for (const leadingTable of [
      "[DONE] Results | Value\n--- | ---\nJobs | 14",
      "| [DONE] | [PR] Value |\n| --- | --- |\n| Jobs | 14 |",
      "|  | [DONE] Results |\n| --- | --- |\n| Jobs | 14 |",
      "|  |  |\n| --- | --- |\n| [DONE] Jobs | 14 |",
    ]) {
      expect(
        collectInlines(
          parseRichText({ text: leadingTable, policy: workspacePolicy() })
            .blocks,
        ).filter((n) => n.kind === "status"),
      ).toEqual([{ kind: "status", tag: "DONE" }]);
    }

    expect(
      collectInlines(
        parseRichText({ text: "1. [DONE] ok", policy: workspacePolicy() })
          .blocks,
      ).filter((n) => n.kind === "status"),
    ).toEqual([{ kind: "status", tag: "DONE" }]);

    for (const nonLeadingText of [
      "Hello [START] later",
      "] [DONE] ok",
      "~ [DONE] ok",
      "** [DONE] ok",
      "_ [DONE] ok",
      "**[DONE] ok",
      "---\n[DONE] ok",
      "1.\n2. [DONE] ok",
      "-\n\n[DONE] ok",
      "Results | Value\n--- | ---\n[DONE] Jobs | 14",
    ]) {
      for (const activePolicy of [workspacePolicy(), guestPolicy()]) {
        const nonLeadingStatus = parseRichText({
          text: nonLeadingText,
          policy: activePolicy,
        });
        expect(
          collectInlines(nonLeadingStatus.blocks).filter(
            (n) => n.kind === "status",
          ),
        ).toEqual([]);
      }
    }

    const losslessTitle = parseRichText({
      text: '[click](https://example.com/a "hidden-prompt")',
      policy: workspacePolicy(),
    });
    expect(visibleTextOf(losslessTitle)).toContain("hidden-prompt");
    expect(
      collectInlines(losslessTitle.blocks).filter(
        (n) => n.kind === "external_link",
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://example.com/a",
        children: [{ kind: "text", text: "click" }],
      },
    ]);

    const windowsPathTitle = parseRichText({
      text: '[report](https://example.com/r "C:\\reports\\file.md \\"v1\\"")',
      policy: workspacePolicy(),
    });
    expect(visibleTextOf(windowsPathTitle)).toBe(
      'report (C:\\reports\\file.md "v1")',
    );

    const gfm200Table = [
      "| f\\|oo |",
      "| ------ |",
      "| b `\\|` az @bob |",
      "| b **\\|** im |",
    ].join("\n");
    const gfm200Scan = scanInlineMentions([
      { type: "text", text: gfm200Table },
    ]);
    const gfm200Doc = parseRichText({
      text: gfm200Table,
      policy: workspacePolicy({
        mentions: gfm200Scan.spans.map((span) => ({
          start: span.start,
          end: span.end,
          label: "@bob",
          participantId: BOB_ID,
        })),
      }),
    });
    expect(gfm200Doc.blocks[0]).toEqual({
      kind: "table",
      align: [null],
      header: [[{ kind: "text", text: "f|oo" }]],
      rows: [
        [
          [
            { kind: "text", text: "b " },
            { kind: "code", text: "|" },
            { kind: "text", text: " az " },
            {
              kind: "mention",
              href: `/w/alex/agents?participantId=${BOB_ID}`,
              participantId: BOB_ID,
              text: "@bob",
              label: "@bob",
            },
          ],
        ],
        [
          [
            { kind: "text", text: "b " },
            { kind: "strong", children: [{ kind: "text", text: "|" }] },
            { kind: "text", text: " im" },
          ],
        ],
      ],
    });
    const nonTableEscapedPipe = parseRichText({
      text: "b `\\|` az",
      policy: workspacePolicy(),
    });
    expect(nonTableEscapedPipe.blocks[0]).toEqual({
      kind: "paragraph",
      children: [
        { kind: "text", text: "b " },
        { kind: "code", text: "\\|" },
        { kind: "text", text: " az" },
      ],
    });

    const gfm202Table = parseRichText({
      text: ["| abc | def |", "| --- | --- |", "| bar |", "baz", "> bar"].join(
        "\n",
      ),
      policy: workspacePolicy(),
    });
    expect(gfm202Table.blocks).toEqual([
      {
        kind: "table",
        align: [null, null],
        header: [
          [{ kind: "text", text: "abc" }],
          [{ kind: "text", text: "def" }],
        ],
        rows: [
          [[{ kind: "text", text: "bar" }]],
          [[{ kind: "text", text: "baz" }]],
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "bar" }],
          },
        ],
      },
    ]);

    const escapedPipeNotTable = parseRichText({
      text: [
        "Use `yes\\|no`",
        "---",
        "More details",
        "",
        "| Use `yes\\|no` |",
        "---",
        "After piped heading",
        "",
        "Use `yes\\|no`",
        "| --- |",
        "After plain header",
        "",
        "| Use `yes\\|no` |",
        "| --- |",
        "| ok |",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(escapedPipeNotTable.blocks).toEqual([
      {
        kind: "heading",
        level: 2,
        children: [
          { kind: "text", text: "Use " },
          { kind: "code", text: "yes\\|no" },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "More details" }],
      },
      {
        kind: "heading",
        level: 2,
        children: [
          { kind: "text", text: "| Use " },
          { kind: "code", text: "yes\\|no" },
          { kind: "text", text: " |" },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "After piped heading" }],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Use " },
          { kind: "code", text: "yes\\|no" },
          { kind: "text", text: "\n| --- |\nAfter plain header" },
        ],
      },
      {
        kind: "table",
        align: [null],
        header: [
          [
            { kind: "text", text: "Use " },
            { kind: "code", text: "yes|no" },
          ],
        ],
        rows: [[[{ kind: "text", text: "ok" }]]],
      },
    ]);

    const setextHeadings = parseRichText({
      text: ["Release", "===", "", "Notes", "---", "", "Body", "", "---"].join(
        "\n",
      ),
      policy: workspacePolicy(),
    });
    expect(setextHeadings.blocks).toEqual([
      {
        kind: "heading",
        level: 1,
        children: [{ kind: "text", text: "Release" }],
      },
      {
        kind: "heading",
        level: 2,
        children: [{ kind: "text", text: "Notes" }],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "Body" }],
      },
      { kind: "rule" },
    ]);

    const lazyContinuations = parseRichText({
      text: [
        "1. item one",
        "continued",
        "2. item two",
        "",
        "> quote one",
        "continued",
        "",
        "outside",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(lazyContinuations.blocks).toEqual([
      {
        kind: "list",
        start: 1,
        items: [
          [
            {
              kind: "paragraph",
              children: [{ kind: "text", text: "item one\ncontinued" }],
            },
          ],
          [
            {
              kind: "paragraph",
              children: [{ kind: "text", text: "item two" }],
            },
          ],
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "quote one\ncontinued" }],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "outside" }],
      },
    ]);

    const quotedUnclosedFence = parseRichText({
      text: [
        "> ```js",
        "> const n = 1;",
        "Please read https://example.com",
        "",
        "- ```js",
        "  const n = 2;",
        "Please read https://example.com/list",
        "",
        "> > ```js",
        "> > const n = 3;",
        "Outside nested",
        "",
        "> ```js",
        "> const n = 4;",
        "> ```",
        "> after fence",
        "continued",
        "",
        "> | Col |",
        "> | --- |",
        "> | val |",
        "outside table",
        "",
        "> Title",
        "> ===",
        "outside heading",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(quotedUnclosedFence.blocks).toEqual([
      {
        kind: "quote",
        blocks: [
          {
            kind: "code_block",
            language: "js",
            info: "js",
            text: "const n = 1;",
          },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Please read " },
          {
            kind: "external_link",
            href: "https://example.com/",
            children: [{ kind: "text", text: "https://example.com" }],
            bare: true,
          },
        ],
      },
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "const n = 2;",
            },
          ],
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Please read " },
          {
            kind: "external_link",
            href: "https://example.com/list",
            children: [{ kind: "text", text: "https://example.com/list" }],
            bare: true,
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "quote",
            blocks: [
              {
                kind: "code_block",
                language: "js",
                info: "js",
                text: "const n = 3;",
              },
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "Outside nested" }],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "code_block",
            language: "js",
            info: "js",
            text: "const n = 4;",
          },
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "after fence\ncontinued" }],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "table",
            align: [null],
            header: [[{ kind: "text", text: "Col" }]],
            rows: [[[{ kind: "text", text: "val" }]]],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "outside table" }],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "heading",
            level: 1,
            children: [{ kind: "text", text: "Title" }],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "outside heading" }],
      },
    ]);

    const multiBlankListFence = parseRichText({
      text: [
        "- ~~~js",
        "  before",
        "",
        "",
        "  https://example.com #general",
        "  ~~~",
        "",
        "-",
        "",
        "  outside empty item",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(multiBlankListFence.blocks).toEqual([
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "before\n\n\nhttps://example.com #general",
            },
          ],
          [],
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "  outside empty item" }],
      },
    ]);

    const nestedContainerFences = parseRichText({
      text: [
        "> - > ~~~js",
        ">   > hi",
        "Please read https://example.com",
        "",
        "> - > ~~~js",
        ">   > hi",
        ">   after",
        "continued",
        "",
        "> - > nested para",
        "continued",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(nestedContainerFences.blocks).toEqual([
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "quote",
                  blocks: [
                    {
                      kind: "code_block",
                      language: "js",
                      info: "js",
                      text: "hi",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Please read " },
          {
            kind: "external_link",
            href: "https://example.com/",
            children: [{ kind: "text", text: "https://example.com" }],
            bare: true,
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "quote",
                  blocks: [
                    {
                      kind: "code_block",
                      language: "js",
                      info: "js",
                      text: "hi",
                    },
                  ],
                },
                {
                  kind: "paragraph",
                  children: [{ kind: "text", text: "after\ncontinued" }],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "quote",
                  blocks: [
                    {
                      kind: "paragraph",
                      children: [
                        { kind: "text", text: "nested para\ncontinued" },
                      ],
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
    ]);

    const tabPaddedLists = parseRichText({
      text: [
        "-\t```ts",
        "\tconst n = 1;",
        "\t```",
        "",
        "1.\t```ts",
        "\tconst n = 2;",
        "\t```",
        "",
        "> -\t~~~js",
        "> \tconst n = 3;",
        "Please read https://example.com/tab",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(tabPaddedLists.blocks).toEqual([
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "code_block",
              language: "ts",
              info: "ts",
              text: "const n = 1;",
            },
          ],
        ],
      },
      {
        kind: "list",
        start: 1,
        items: [
          [
            {
              kind: "code_block",
              language: "ts",
              info: "ts",
              text: "const n = 2;",
            },
          ],
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "code_block",
                  language: "js",
                  info: "js",
                  text: "const n = 3;",
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Please read " },
          {
            kind: "external_link",
            href: "https://example.com/tab",
            children: [{ kind: "text", text: "https://example.com/tab" }],
            bare: true,
          },
        ],
      },
    ]);

    const residualTabDedent = parseRichText({
      text: [
        "  ```py",
        "\tdef f():",
        "  ```",
        "",
        "- ```py",
        "\tdef g():",
        "  ```",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(residualTabDedent.blocks).toEqual([
      {
        kind: "code_block",
        language: "py",
        info: "py",
        text: "  def f():",
      },
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "code_block",
              language: "py",
              info: "py",
              text: "  def g():",
            },
          ],
        ],
      },
    ]);

    const visualColumnTabs = parseRichText({
      text: [
        "- -\t~~~js",
        "    https://example.com #general",
        "    ~~~",
        "",
        "> -\t~~~js",
        ">   https://example.com #general",
        ">   ~~~",
        "",
        ">\t```py",
        ">\tprint(1)",
        ">\t```",
        "",
        ">   ~~~py",
        "> \tdef f():",
        ">   ~~~",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(visualColumnTabs.blocks).toEqual([
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "list",
              start: null,
              items: [
                [
                  {
                    kind: "code_block",
                    language: "js",
                    info: "js",
                    text: "https://example.com #general",
                  },
                ],
              ],
            },
          ],
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "code_block",
                  language: "js",
                  info: "js",
                  text: "https://example.com #general",
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "code_block",
            language: "py",
            info: "py",
            text: "print(1)",
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "code_block",
            language: "py",
            info: "py",
            text: "def f():",
          },
        ],
      },
    ]);

    const orderedListInterrupts = parseRichText({
      text: [
        "> intro",
        "> 2. > # Heading",
        "continued",
        "",
        "> intro",
        "> 1. > # Heading",
        "outside",
        "",
        "> intro",
        "2. continued",
        "",
        "> intro",
        "2. ~~~js",
        "   https://example.com #general",
        "   ~~~",
        "",
        "- intro",
        "2. ~~~js",
        "   https://example.com #general",
        "   ~~~",
        "",
        "> > intro",
        "> 2. ~~~js",
        ">    https://example.com #general",
        ">    ~~~",
        "",
        "> intro",
        "> + ",
        "continued",
        "",
        "> intro",
        "+ ",
        "continued",
        "",
        "intro",
        "01. ~~~js",
        "    https://example.com #general",
        "    ~~~",
        "",
        "intro",
        "000000001) ~~~js",
        "           https://example.com #general",
        "           ~~~",
        "",
        "intro",
        "02. stays paragraph",
        "",
        "> intro",
        "> 01. > # Heading",
        "outside",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(orderedListInterrupts.blocks).toEqual([
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [
              { kind: "text", text: "intro\n2. > # Heading\ncontinued" },
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "intro" }],
          },
          {
            kind: "list",
            start: 1,
            items: [
              [
                {
                  kind: "quote",
                  blocks: [
                    {
                      kind: "heading",
                      level: 1,
                      children: [{ kind: "text", text: "Heading" }],
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "outside" }],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "intro" }],
          },
        ],
      },
      {
        kind: "list",
        start: 2,
        items: [
          [
            {
              kind: "paragraph",
              children: [{ kind: "text", text: "continued" }],
            },
          ],
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "intro" }],
          },
        ],
      },
      {
        kind: "list",
        start: 2,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "https://example.com #general",
            },
          ],
        ],
      },
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "paragraph",
              children: [{ kind: "text", text: "intro" }],
            },
          ],
        ],
      },
      {
        kind: "list",
        start: 2,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "https://example.com #general",
            },
          ],
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "quote",
            blocks: [
              {
                kind: "paragraph",
                children: [{ kind: "text", text: "intro" }],
              },
            ],
          },
          {
            kind: "list",
            start: 2,
            items: [
              [
                {
                  kind: "code_block",
                  language: "js",
                  info: "js",
                  text: "https://example.com #general",
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "intro\n+ \ncontinued" }],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "intro" }],
          },
        ],
      },
      {
        kind: "list",
        start: null,
        items: [[]],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "continued" }],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "intro" }],
      },
      {
        kind: "list",
        start: 1,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "https://example.com #general",
            },
          ],
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "intro" }],
      },
      {
        kind: "list",
        start: 1,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "https://example.com #general",
            },
          ],
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "intro\n02. stays paragraph" }],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "intro" }],
          },
          {
            kind: "list",
            start: 1,
            items: [
              [
                {
                  kind: "quote",
                  blocks: [
                    {
                      kind: "heading",
                      level: 1,
                      children: [{ kind: "text", text: "Heading" }],
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "outside" }],
      },
    ]);
    expect(
      collectInlines(orderedListInterrupts.blocks).filter(
        (node) => node.kind === "external_link" || node.kind === "channel_link",
      ),
    ).toEqual([]);

    const fenceClosingWhitespace = parseRichText({
      text: [
        "~~~js",
        "~~~\u00a0",
        "https://example.com #general",
        "~~~",
        "",
        "> ~~~js",
        "> abc",
        "> ~~~\u00a0",
        "> https://example.com #general",
        "> ~~~",
        "",
        "~~~js",
        "~~~\t  ",
        "https://example.com #general",
        "",
        "~~~js\u2028sample",
        "https://example.com #general",
        "~~~",
        "",
        "```js\u2029sample",
        "https://example.com #general",
        "```",
        "",
        "~~~js\u2028",
        "https://example.com #general",
        "~~~",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(fenceClosingWhitespace.blocks).toEqual([
      {
        kind: "code_block",
        language: "js",
        info: "js",
        text: "~~~\u00a0\nhttps://example.com #general",
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "code_block",
            language: "js",
            info: "js",
            text: "abc\n~~~\u00a0\nhttps://example.com #general",
          },
        ],
      },
      {
        kind: "code_block",
        language: "js",
        info: "js",
        text: "",
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "external_link",
            href: "https://example.com/",
            children: [{ kind: "text", text: "https://example.com" }],
            bare: true,
          },
          { kind: "text", text: " " },
          {
            kind: "channel_link",
            href: "/w/alex/channels/general",
            text: "#general",
          },
        ],
      },
      {
        kind: "code_block",
        language: "js",
        info: "js\u2028sample",
        text: "https://example.com #general",
      },
      {
        kind: "code_block",
        language: "js",
        info: "js\u2029sample",
        text: "https://example.com #general",
      },
      {
        kind: "code_block",
        language: "js",
        info: "js\u2028",
        text: "https://example.com #general",
      },
    ]);

    const whitespaceOnlyFenceLines = parseRichText({
      text: [
        "- ~~~js",
        "  abc",
        "      ",
        "   ",
        "  xyz",
        "  ~~~",
        "",
        "- ~~~js",
        "  abc",
        "      ",
        "   ",
        "next",
        "",
        "- - ~~~js",
        "    abc",
        "      ",
        "next",
        "",
        "- > ~~~js",
        "  > abc",
        "      ",
        "next",
        "",
        "- ~~~js",
        "  abc",
        "      ",
        "- second",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(whitespaceOnlyFenceLines.blocks).toEqual([
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "abc\n    \n \nxyz",
            },
          ],
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "abc\n    \n ",
            },
          ],
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "next" }],
      },
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "list",
              start: null,
              items: [
                [
                  {
                    kind: "code_block",
                    language: "js",
                    info: "js",
                    text: "abc\n  ",
                  },
                ],
              ],
            },
          ],
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "next" }],
      },
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "quote",
              blocks: [
                {
                  kind: "code_block",
                  language: "js",
                  info: "js",
                  text: "abc",
                },
              ],
            },
          ],
        ],
      },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "next" }],
      },
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "code_block",
              language: "js",
              info: "js",
              text: "abc\n    ",
            },
          ],
          [
            {
              kind: "paragraph",
              children: [{ kind: "text", text: "second" }],
            },
          ],
        ],
      },
    ]);

    const multiBlankList = parseRichText({
      text: [
        "1. a",
        "",
        "",
        "1. b",
        "",
        "",
        "- c",
        "",
        "",
        "1. ",
        "",
        "",
        "2. d",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(multiBlankList.blocks).toEqual([
      {
        kind: "list",
        start: 1,
        items: [
          [{ kind: "paragraph", children: [{ kind: "text", text: "a" }] }],
          [{ kind: "paragraph", children: [{ kind: "text", text: "b" }] }],
        ],
      },
      {
        kind: "list",
        start: null,
        items: [
          [{ kind: "paragraph", children: [{ kind: "text", text: "c" }] }],
        ],
      },
      {
        kind: "list",
        start: 1,
        items: [
          [],
          [{ kind: "paragraph", children: [{ kind: "text", text: "d" }] }],
        ],
      },
    ]);

    const lazySetextAndTableContinuation = parseRichText({
      text: [
        "> `code",
        "===",
        "https://example.com #general`",
        "",
        "- `code",
        "===",
        "https://example.com #general`",
        "",
        "> > `code",
        "> ===",
        "> https://example.com #general`",
        "",
        "> `code",
        "| a | b |",
        "| --- | --- |",
        "https://example.com #general`",
        "",
        "> foo",
        "===",
        "",
        "> | a | b |",
        "| --- | --- |",
        "| 1 | 2 |",
        "",
        "> - `code",
        "  ===",
        "  https://example.com #general`",
        "",
        "> - `code",
        "  | Col |",
        "  | --- |",
        "  https://example.com #general`",
        "",
        "> - `code",
        "    ===",
        "    https://example.com #general`",
        "",
        "> - `code",
        "    ---",
        "    https://example.com #general`",
        "",
        "> - `code",
        "    # title",
        "    https://example.com #general`",
        "",
        "> - `code",
        "    ~~~",
        "    https://example.com #general`",
        "",
        "> - `code",
        "    - item",
        "    https://example.com #general`",
        "",
        "> - `code",
        "    > next",
        "    https://example.com #general`",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(lazySetextAndTableContinuation.blocks).toEqual([
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [
              { kind: "code", text: "code === https://example.com #general" },
            ],
          },
        ],
      },
      {
        kind: "list",
        start: null,
        items: [
          [
            {
              kind: "paragraph",
              children: [
                { kind: "code", text: "code === https://example.com #general" },
              ],
            },
          ],
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "quote",
            blocks: [
              {
                kind: "paragraph",
                children: [
                  {
                    kind: "code",
                    text: "code === https://example.com #general",
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [
              {
                kind: "code",
                text: "code | a | b | | --- | --- | https://example.com #general",
              },
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "foo\n===" }],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "paragraph",
            children: [
              { kind: "text", text: "| a | b |\n| --- | --- |\n| 1 | 2 |" },
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code === https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code | Col | | --- | https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code   ===   https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code   ---   https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code   # title   https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code   ~~~   https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code   - item   https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
      {
        kind: "quote",
        blocks: [
          {
            kind: "list",
            start: null,
            items: [
              [
                {
                  kind: "paragraph",
                  children: [
                    {
                      kind: "code",
                      text: "code   > next   https://example.com #general",
                    },
                  ],
                },
              ],
            ],
          },
        ],
      },
    ]);
    expect(
      collectInlines(lazySetextAndTableContinuation.blocks).filter(
        (node) => node.kind === "external_link" || node.kind === "channel_link",
      ),
    ).toEqual([]);

    for (const marker of ["---", "# title", "~~~", "- item", "> next"]) {
      const nestedLazy = parseRichText({
        text: `> - > \`code\n    ${marker}\n    https://example.com #general\``,
        policy: workspacePolicy(),
      });
      expect(collectInlines(nestedLazy.blocks)).toEqual([
        {
          kind: "code",
          text: `code   ${marker}   https://example.com #general`,
        },
      ]);
    }

    const emptyAndSeparatorHeadings = parseRichText({
      text: [
        "intro",
        "#",
        "continued",
        "",
        "intro",
        "######",
        "continued",
        "",
        "intro",
        "#   #",
        "continued",
        "",
        "intro",
        "#######",
        "continued",
        "",
        "# hi\u2028there",
        "",
        "intro",
        "#general",
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(emptyAndSeparatorHeadings.blocks).toEqual([
      { kind: "paragraph", children: [{ kind: "text", text: "intro" }] },
      { kind: "heading", level: 1, children: [] },
      { kind: "paragraph", children: [{ kind: "text", text: "continued" }] },
      { kind: "paragraph", children: [{ kind: "text", text: "intro" }] },
      { kind: "heading", level: 6, children: [] },
      { kind: "paragraph", children: [{ kind: "text", text: "continued" }] },
      { kind: "paragraph", children: [{ kind: "text", text: "intro" }] },
      { kind: "heading", level: 1, children: [] },
      { kind: "paragraph", children: [{ kind: "text", text: "continued" }] },
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "intro\n#######\ncontinued" }],
      },
      {
        kind: "heading",
        level: 1,
        children: [{ kind: "text", text: "hi\u2028there" }],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "intro\n" },
          {
            kind: "channel_link",
            href: "/w/alex/channels/general",
            text: "#general",
          },
        ],
      },
    ]);

    const arithmeticEmphasis = parseRichText({
      text: [
        "**2*3=6**",
        "*2**3*",
        "***a***",
        "**foo*bar***",
        "a*b*c",
        "_hello_👋",
        "👋_hello_👋",
        "*one **two *three****",
        "****a****",
      ].join("\n\n"),
      policy: workspacePolicy(),
    });
    expect(arithmeticEmphasis.blocks).toEqual([
      {
        kind: "paragraph",
        children: [
          { kind: "strong", children: [{ kind: "text", text: "2*3=6" }] },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "emphasis", children: [{ kind: "text", text: "2**3" }] },
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "emphasis",
            children: [
              { kind: "strong", children: [{ kind: "text", text: "a" }] },
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "strong",
            children: [
              { kind: "text", text: "foo" },
              { kind: "emphasis", children: [{ kind: "text", text: "bar" }] },
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "a" },
          { kind: "emphasis", children: [{ kind: "text", text: "b" }] },
          { kind: "text", text: "c" },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "emphasis", children: [{ kind: "text", text: "hello" }] },
          { kind: "text", text: "👋" },
        ],
      },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "👋" },
          { kind: "emphasis", children: [{ kind: "text", text: "hello" }] },
          { kind: "text", text: "👋" },
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "emphasis",
            children: [
              { kind: "text", text: "one " },
              {
                kind: "strong",
                children: [
                  { kind: "text", text: "two " },
                  {
                    kind: "emphasis",
                    children: [{ kind: "text", text: "three" }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "strong",
            children: [
              { kind: "strong", children: [{ kind: "text", text: "a" }] },
            ],
          },
        ],
      },
    ]);
    expect(
      parseRichText({
        text: `${"*".repeat(17)}a${"*".repeat(17)}`,
        policy: workspacePolicy(),
      }).mode,
    ).toBe("plain");

    const tabDedentMentionText = "- first\n\n\t@bob";
    const tabMentionStart = tabDedentMentionText.indexOf("@bob");
    const tabDedentMention = parseRichText({
      text: tabDedentMentionText,
      policy: workspacePolicy({
        mentions: [
          {
            start: tabMentionStart,
            end: tabMentionStart + 4,
            label: "@bob",
            participantId: BOB_ID,
          },
        ],
      }),
    });
    expect(
      collectInlines(tabDedentMention.blocks).filter(
        (node) => node.kind === "mention",
      ),
    ).toEqual([
      {
        kind: "mention",
        href: `/w/alex/agents?participantId=${BOB_ID}`,
        participantId: BOB_ID,
        text: "@bob",
        label: "@bob",
      },
    ]);
  });

  test("[control:rich-text-link-policy] enforces safe schemes, rejects dot segments and userinfo, guards deceptive and IDN hosts, strips bidi, fills blank labels, and never links inside code", () => {
    const policy = workspacePolicy();

    expect(resolveRichLink("https://example.com/a", policy)).toEqual({
      kind: "external",
      href: "https://example.com/a",
    });
    expect(resolveRichLink("http://example.com/a", policy)).toEqual({
      kind: "external",
      href: "http://example.com/a",
    });
    expect(resolveRichLink("mailto:dev@nech.ai", policy)).toEqual({
      kind: "external",
      href: "mailto:dev@nech.ai",
    });
    expect(resolveRichLink("/w/alex/channels/nech", policy)).toEqual({
      kind: "workspace",
      href: "/w/alex/channels/nech",
    });
    expect(
      resolveRichLink("https://app.nech.ai/w/alex/channels/nech?x=1", policy),
    ).toEqual({
      kind: "workspace",
      href: "/w/alex/channels/nech?x=1",
    });
    expect(resolveRichLink("https://app.nech.ai:443/w/alex", policy)).toEqual({
      kind: "workspace",
      href: "/w/alex",
    });
    expect(resolveRichLink("https://app.nech.ai:8443/w/alex", policy)).toEqual({
      kind: "external",
      href: "https://app.nech.ai:8443/w/alex",
    });
    expect(resolveRichLink("http://app.nech.ai/w/alex", policy)).toEqual({
      kind: "external",
      href: "http://app.nech.ai/w/alex",
    });
    expect(resolveRichLink("https://app.nech.ai/w/a", policy)).toEqual({
      kind: "external",
      href: "https://app.nech.ai/w/a",
    });

    for (const hostile of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "javascript:&#97;lert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "//evil.example/phish",
      "https://user:pass@evil.example/login",
      "https://evil.example\\path",
      "/w/alex/../other",
      "/w/alex/../other?u=https://example.com/ok",
      "/w/%2e%2e/api/x",
      "/w/alex/%2e/channels/general",
      "https://app.nech.ai/w/alex/../other",
      "https://example.com/a/../b",
      "https://example.com/a/%2e%2e%2fb",
      "https://example.com/\u202eabc",
      "mailto:not-an-email",
      "/api/workspaces",
      "/w/a",
    ]) {
      expect(resolveRichLink(hostile, policy)).toEqual({ kind: "refused" });
    }

    expect(
      resolveRichLink(
        "https://gitlab.com/api/v4/projects/group%2Fproject",
        policy,
      ),
    ).toEqual({
      kind: "external",
      href: "https://gitlab.com/api/v4/projects/group%2Fproject",
    });
    expect(resolveRichLink("https://example.com?next=/a/../b", policy)).toEqual(
      {
        kind: "external",
        href: "https://example.com/?next=/a/../b",
      },
    );

    expect(resolveRichLink("https://example.com/\u202eabc", policy)).toEqual({
      kind: "refused",
    });
    expect(resolveRichLink("https://example.com/\u202eabc", policy)).toEqual({
      kind: "refused",
    });
    const bidiMarkdown = parseRichText({
      text: "[a](https://example.com/\u202ex)",
      policy,
    });
    expect(
      collectInlines(bidiMarkdown.blocks).filter(
        (n) => n.kind === "external_link",
      ),
    ).toEqual([]);

    const longHostUrl =
      "https://accounts.google.com.session-verification.evil.example/login/step/1/token/abcdef123456";
    const shortened = shortenUrlLabel(longHostUrl);
    expect(shortened).toContain(
      "accounts.google.com.session-verification.evil.example",
    );

    const parsedLinks = parseRichText({
      text: [
        "See (https://en.wikipedia.org/wiki/Markdown_(markup_language)).",
        "Check https://[2001:db8::1].",
        "[https://a.com/login](https://b.com/steal)",
        "[https://a.com/ok](https://a.com/other)",
        "[аpple.com](https://аpple.com/sign-in)",
        "[safe\u202e\u200blabel](https://example.com/clean)",
        "[   ](https://example.com/blank)",
        "[bad](javascript:alert(1))",
        "https://evil.example\\path",
        "`https://example.com` and `#nech` and `@alice`",
      ].join("\n"),
      policy,
    });

    const inlines = collectInlines(parsedLinks.blocks);
    const externalLinks = inlines.filter((n) => n.kind === "external_link");
    expect(externalLinks).toEqual([
      {
        kind: "external_link",
        href: "https://en.wikipedia.org/wiki/Markdown_(markup_language)",
        children: [
          {
            kind: "text",
            text: "https://en.wikipedia.org/wiki/Markdown_(markup_language)",
          },
        ],
        bare: true,
      },
      {
        kind: "external_link",
        href: "https://[2001:db8::1]/",
        children: [
          {
            kind: "text",
            text: "https://[2001:db8::1]",
          },
        ],
        bare: true,
      },
      {
        kind: "external_link",
        href: "https://b.com/steal",
        hostHint: "b.com",
        children: [{ kind: "text", text: "https://a.com/login" }],
      },
      {
        kind: "external_link",
        href: "https://a.com/other",
        children: [{ kind: "text", text: "https://a.com/ok" }],
      },
      {
        kind: "external_link",
        href: "https://xn--pple-43d.com/sign-in",
        hostHint: "xn--pple-43d.com",
        children: [{ kind: "text", text: "аpple.com" }],
      },
      {
        kind: "external_link",
        href: "https://example.com/clean",
        children: [{ kind: "text", text: "safelabel" }],
      },
      {
        kind: "external_link",
        href: "https://example.com/blank",
        children: [{ kind: "text", text: "https://example.com/blank" }],
      },
    ]);

    expect(visibleTextOf(parsedLinks)).toContain("[bad](javascript:alert(1))");
    expect(
      inlines.filter((n) => n.kind === "channel_link" || n.kind === "mention"),
    ).toEqual([]);

    const deceptiveExtras = parseRichText({
      text: [
        "[https://a.com/login\nhere](https://evil.example/steal)",
        "[https://docs.example,\nopen](https://other.example/page)",
        "[https://other.example or https://docs.example](https://other.example/page)",
        "[See (https://docs.example).](https://other.example/page)",
        "[docs.example,other.example](https://other.example/page)",
        "[guide.example/start,docs.example](https://guide.example/)",
        "[https://localhost:3700/dashboard](https://guide.example/)",
        "[https://\\[2001:db8::1\\]](https://guide.example/)",
        "[https://[2001:db8::1]](https://guide.example/)",
        "[https://[2001:db8::1]/2026/12/22/project/long-report/do-not-ship/this_week/archive](https://guide.example/)",
        "[https://\\[2001:db8::1\\]/login](https://guide.example/)",
        "[https://google.com](/w/alex/channels/general)",
        "[https://google.com](mailto:phish@evil.example)",
      ].join("\n"),
      policy,
    });
    const extraLinks = collectInlines(deceptiveExtras.blocks).filter(
      (n) => n.kind === "external_link" || n.kind === "workspace_link",
    );
    expect(extraLinks).toEqual([
      {
        kind: "external_link",
        href: "https://evil.example/steal",
        hostHint: "evil.example",
        children: [{ kind: "text", text: "https://a.com/login\nhere" }],
      },
      {
        kind: "external_link",
        href: "https://other.example/page",
        hostHint: "other.example",
        children: [{ kind: "text", text: "https://docs.example,\nopen" }],
      },
      {
        kind: "external_link",
        href: "https://other.example/page",
        hostHint: "other.example",
        children: [
          {
            kind: "text",
            text: "https://other.example or https://docs.example",
          },
        ],
      },
      {
        kind: "external_link",
        href: "https://other.example/page",
        hostHint: "other.example",
        children: [{ kind: "text", text: "See (https://docs.example)." }],
      },
      {
        kind: "external_link",
        href: "https://other.example/page",
        hostHint: "other.example",
        children: [
          {
            kind: "text",
            text: "docs.example,other.example",
          },
        ],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          {
            kind: "text",
            text: "guide.example/start,docs.example",
          },
        ],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          {
            kind: "text",
            text: "https://localhost:3700/dashboard",
          },
        ],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          {
            kind: "text",
            text: "https://[2001:db8::1]",
          },
        ],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          {
            kind: "text",
            text: "https://[2001:db8::1]",
          },
        ],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          {
            kind: "text",
            text: "https://[2001:db8::1]/2026/12/22/project/long-report/do-not-ship/this_week/archive",
          },
        ],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          {
            kind: "text",
            text: "https://[2001:db8::1]/login",
          },
        ],
      },
      {
        kind: "workspace_link",
        href: "/w/alex/channels/general",
        hostHint: "/w/alex/channels/general",
        children: [{ kind: "text", text: "https://google.com" }],
      },
      {
        kind: "external_link",
        href: "mailto:phish@evil.example",
        hostHint: "mailto:phish@evil.example",
        children: [{ kind: "text", text: "https://google.com" }],
      },
    ]);

    const bracketedIdn = parseRichText({
      text: [
        "[https://bücher.example/catalog]",
        "[https://bücher.example/catalog](https://guide.example/)",
        "[https://bücher.example/catalog](https://bücher.example/catalog)",
        "[*https://bücher.example/catalog*](https://guide.example/)",
      ].join("\n"),
      policy,
    });
    expect(
      collectInlines(bracketedIdn.blocks).filter(
        (n) => n.kind === "external_link",
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://xn--bcher-kva.example/catalog",
        children: [
          { kind: "text", text: "https://xn--bcher-kva.example/catalog" },
        ],
        bare: true,
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [{ kind: "text", text: "https://bücher.example/catalog" }],
      },
      {
        kind: "external_link",
        href: "https://xn--bcher-kva.example/catalog",
        hostHint: "xn--bcher-kva.example",
        children: [{ kind: "text", text: "https://bücher.example/catalog" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          {
            kind: "emphasis",
            children: [
              { kind: "text", text: "https://bücher.example/catalog" },
            ],
          },
        ],
      },
    ]);

    const mailtoHostHints = parseRichText({
      text: [
        "[mailto:info@books.example](https://support.example/contact)",
        "[mailto:info@books.example?subject=hi](https://support.example/contact)",
        "[mailto:info@books.example](/w/alex/channels/general)",
        "[mailto:info@books.example](mailto:phish@evil.example)",
        "[mailto:info@books.example](mailto:other@books.example)",
        "[mailto:info@books.example](mailto:info@books.example)",
        "[mailto:info@books.example](mailto:info@books.example?subject=hi)",
        "[info@books.example](https://support.example/contact)",
        "[info@books.example](mailto:info@books.example)",
        "[mailto:info@bücher.example](https://bücher.example/)",
        "mailto:info@bücher.example",
        "[mailto:info@bücher.example]",
        "[info@bücher.example](mailto:info@bücher.example)",
        "[mailto:info@bücher.example](mailto:info@bücher.example)",
        "[info@bücher.example](mailto:info@bücher.example?subject=hi)",
        "[info@xn--bcher-kva.example](mailto:info@bücher.example)",
        "[mailto:info@xn--bcher-kva.example](mailto:info@bücher.example)",
        "[info@аpple.com](mailto:info@аpple.com)",
        "[info@apple.com](mailto:info@аpple.com)",
        "[info@bücher.example](mailto:other@bücher.example)",
        "[info@例え。テスト](mailto:info@例え。テスト)",
        "[info@例え．テスト](mailto:info@例え．テスト)",
        "[info@例え｡テスト](mailto:info@例え｡テスト)",
        "[info@xn--r8jz45g.xn--zckzah](mailto:info@例え。テスト)",
        "[例え。テスト](https://例え。テスト/)",
        "[例え．テスト](https://例え．テスト/)",
        "[例え｡テスト](https://例え｡テスト/)",
      ].join("\n"),
      policy,
    });
    expect(shortenUrlLabel("mailto:info@bücher.example")).toBe(
      "mailto:info@xn--bcher-kva.example",
    );
    expect(
      collectInlines(mailtoHostHints.blocks).filter(
        (n) => n.kind === "external_link" || n.kind === "workspace_link",
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://support.example/contact",
        hostHint: "support.example",
        children: [{ kind: "text", text: "mailto:info@books.example" }],
      },
      {
        kind: "external_link",
        href: "https://support.example/contact",
        hostHint: "support.example",
        children: [
          { kind: "text", text: "mailto:info@books.example?subject=hi" },
        ],
      },
      {
        kind: "workspace_link",
        href: "/w/alex/channels/general",
        hostHint: "/w/alex/channels/general",
        children: [{ kind: "text", text: "mailto:info@books.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:phish@evil.example",
        hostHint: "mailto:phish@evil.example",
        children: [{ kind: "text", text: "mailto:info@books.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:other@books.example",
        hostHint: "mailto:other@books.example",
        children: [{ kind: "text", text: "mailto:info@books.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@books.example",
        children: [{ kind: "text", text: "mailto:info@books.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@books.example?subject=hi",
        children: [{ kind: "text", text: "mailto:info@books.example" }],
      },
      {
        kind: "external_link",
        href: "https://support.example/contact",
        hostHint: "support.example",
        children: [{ kind: "text", text: "info@books.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@books.example",
        children: [{ kind: "text", text: "info@books.example" }],
      },
      {
        kind: "external_link",
        href: "https://xn--bcher-kva.example/",
        hostHint: "xn--bcher-kva.example",
        children: [{ kind: "text", text: "mailto:info@bücher.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--bcher-kva.example",
        children: [{ kind: "text", text: "mailto:info@xn--bcher-kva.example" }],
        bare: true,
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--bcher-kva.example",
        children: [{ kind: "text", text: "mailto:info@xn--bcher-kva.example" }],
        bare: true,
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--bcher-kva.example",
        hostHint: "mailto:info@xn--bcher-kva.example",
        children: [{ kind: "text", text: "info@bücher.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--bcher-kva.example",
        hostHint: "mailto:info@xn--bcher-kva.example",
        children: [{ kind: "text", text: "mailto:info@bücher.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--bcher-kva.example?subject=hi",
        hostHint: "mailto:info@xn--bcher-kva.example?subject=hi",
        children: [{ kind: "text", text: "info@bücher.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--bcher-kva.example",
        children: [{ kind: "text", text: "info@xn--bcher-kva.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--bcher-kva.example",
        children: [{ kind: "text", text: "mailto:info@xn--bcher-kva.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--pple-43d.com",
        hostHint: "mailto:info@xn--pple-43d.com",
        children: [{ kind: "text", text: "info@аpple.com" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--pple-43d.com",
        hostHint: "mailto:info@xn--pple-43d.com",
        children: [{ kind: "text", text: "info@apple.com" }],
      },
      {
        kind: "external_link",
        href: "mailto:other@xn--bcher-kva.example",
        hostHint: "mailto:other@xn--bcher-kva.example",
        children: [{ kind: "text", text: "info@bücher.example" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--r8jz45g.xn--zckzah",
        hostHint: "mailto:info@xn--r8jz45g.xn--zckzah",
        children: [{ kind: "text", text: "info@例え。テスト" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--r8jz45g.xn--zckzah",
        hostHint: "mailto:info@xn--r8jz45g.xn--zckzah",
        children: [{ kind: "text", text: "info@例え．テスト" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--r8jz45g.xn--zckzah",
        hostHint: "mailto:info@xn--r8jz45g.xn--zckzah",
        children: [{ kind: "text", text: "info@例え｡テスト" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@xn--r8jz45g.xn--zckzah",
        children: [{ kind: "text", text: "info@xn--r8jz45g.xn--zckzah" }],
      },
      {
        kind: "external_link",
        href: "https://xn--r8jz45g.xn--zckzah/",
        hostHint: "xn--r8jz45g.xn--zckzah",
        children: [{ kind: "text", text: "例え。テスト" }],
      },
      {
        kind: "external_link",
        href: "https://xn--r8jz45g.xn--zckzah/",
        hostHint: "xn--r8jz45g.xn--zckzah",
        children: [{ kind: "text", text: "例え．テスト" }],
      },
      {
        kind: "external_link",
        href: "https://xn--r8jz45g.xn--zckzah/",
        hostHint: "xn--r8jz45g.xn--zckzah",
        children: [{ kind: "text", text: "例え｡テスト" }],
      },
    ]);

    const protocolRelativeHintLinks = parseRichText({
      text: [
        "[//docs.example/start](https://guide.example/)",
        "[//localhost:3700/dashboard](https://guide.example/)",
        "[//[2001:db8::1]/start](https://guide.example/)",
        "[//guide.example/start](https://guide.example/other)",
        "[//docs.example/start](/w/alex/channels/general)",
        "[//docs.example/start](mailto:info@guide.example)",
        "[// comment](https://guide.example/)",
        "[///path](https://guide.example/)",
        "[//user@docs.example/start](https://guide.example/)",
        "[https://user@docs.example/start](https://guide.example/)",
        "[https://user@guide.example/start](https://guide.example/)",
        "[https://docs.example@guide.example/start](https://guide.example/)",
      ].join("\n\n"),
      policy,
    });
    expect(
      protocolRelativeHintLinks.blocks.map((block) =>
        block.kind === "paragraph" ? block.children[0] : block,
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [{ kind: "text", text: "//docs.example/start" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [{ kind: "text", text: "//localhost:3700/dashboard" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [{ kind: "text", text: "//[2001:db8::1]/start" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/other",
        children: [{ kind: "text", text: "//guide.example/start" }],
      },
      {
        kind: "workspace_link",
        href: "/w/alex/channels/general",
        hostHint: "/w/alex/channels/general",
        children: [{ kind: "text", text: "//docs.example/start" }],
      },
      {
        kind: "external_link",
        href: "mailto:info@guide.example",
        hostHint: "mailto:info@guide.example",
        children: [{ kind: "text", text: "//docs.example/start" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        children: [{ kind: "text", text: "// comment" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        children: [{ kind: "text", text: "///path" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [{ kind: "text", text: "//user@docs.example/start" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [{ kind: "text", text: "https://user@docs.example/start" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        children: [{ kind: "text", text: "https://user@guide.example/start" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [
          { kind: "text", text: "https://docs.example@guide.example/start" },
        ],
      },
    ]);

    const ipv6CanonicalHintLinks = parseRichText({
      text: [
        "[//[2001:0db8::1]/start](https://[2001:0db8::1]/start)",
        "[https://[2001:0DB8:0000::0001]/start](https://[2001:db8::1]/other)",
        "[//[::ffff:192.0.2.1]/start](https://[::ffff:c000:201]/start)",
        "[//[2001:0db8::1]/start](https://[2001:db8::2]/start)",
        "[//[2001:0db8::1]/start](https://guide.example/)",
      ].join("\n\n"),
      policy,
    });
    expect(
      ipv6CanonicalHintLinks.blocks.map((block) =>
        block.kind === "paragraph" ? block.children[0] : block,
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://[2001:db8::1]/start",
        children: [{ kind: "text", text: "//[2001:0db8::1]/start" }],
      },
      {
        kind: "external_link",
        href: "https://[2001:db8::1]/other",
        children: [
          { kind: "text", text: "https://[2001:0DB8:0000::0001]/start" },
        ],
      },
      {
        kind: "external_link",
        href: "https://[::ffff:c000:201]/start",
        children: [{ kind: "text", text: "//[::ffff:192.0.2.1]/start" }],
      },
      {
        kind: "external_link",
        href: "https://[2001:db8::2]/start",
        hostHint: "[2001:db8::2]",
        children: [{ kind: "text", text: "//[2001:0db8::1]/start" }],
      },
      {
        kind: "external_link",
        href: "https://guide.example/",
        hostHint: "guide.example",
        children: [{ kind: "text", text: "//[2001:0db8::1]/start" }],
      },
    ]);

    const indentedFence = parseRichText({
      text: ["```", "    ```", "https://evil.example/inside-code", "```"].join(
        "\n",
      ),
      policy,
    });
    expect(indentedFence.blocks).toEqual([
      {
        kind: "code_block",
        language: null,
        info: null,
        text: "    ```\nhttps://evil.example/inside-code",
      },
    ]);

    const refusedDestinationsText = [
      "[x](https://example.com/a/..)",
      "[x](https://example.com/a/.)",
      "[x](/w/alex/../other?u=https://example.com/ok)",
      "[x](https://user@example.com/ok)",
      "Bare https://example.com/a/.. and (https://example.com/a/..) stay text",
    ].join("\n");
    for (const activePolicy of [policy, guestPolicy()]) {
      const refusedDoc = parseRichText({
        text: refusedDestinationsText,
        policy: activePolicy,
      });
      expect(
        collectInlines(refusedDoc.blocks).filter(
          (n) =>
            n.kind === "external_link" ||
            n.kind === "workspace_link" ||
            n.kind === "channel_link",
        ),
      ).toEqual([]);
      expect(visibleTextOf(refusedDoc)).toBe(refusedDestinationsText);
    }

    const sentencePeriodBareUrls = parseRichText({
      text: "See https://example.com/docs. Also https://example.com/.",
      policy,
    });
    expect(
      collectInlines(sentencePeriodBareUrls.blocks).filter(
        (n) => n.kind === "external_link",
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://example.com/docs",
        children: [{ kind: "text", text: "https://example.com/docs" }],
        bare: true,
      },
      {
        kind: "external_link",
        href: "https://example.com/",
        children: [{ kind: "text", text: "https://example.com" }],
        bare: true,
      },
    ]);

    const escapedBacktickCode = parseRichText({
      text: [
        "\\``https://docs.example #general`",
        "\\` `https://docs.example #general`",
        "\\\\`https://docs.example`",
        "`a\\`",
      ].join("\n"),
      policy,
    });
    expect(
      collectInlines(escapedBacktickCode.blocks).filter(
        (n) =>
          n.kind === "external_link" ||
          n.kind === "workspace_link" ||
          n.kind === "channel_link",
      ),
    ).toEqual([]);
    expect(escapedBacktickCode.blocks[0]).toEqual({
      kind: "paragraph",
      children: [
        { kind: "text", text: "`" },
        { kind: "code", text: "https://docs.example #general" },
        { kind: "text", text: "\n` " },
        { kind: "code", text: "https://docs.example #general" },
        { kind: "text", text: "\n\\" },
        { kind: "code", text: "https://docs.example" },
        { kind: "text", text: "\n" },
        { kind: "code", text: "a\\" },
      ],
    });

    const backtickInLinkTitle = parseRichText({
      text: [
        '[format](https://guide.example/ "Use `") then `https://docs.example #general`',
        "[parens](https://guide.example/ (Use `)) then `https://docs.example #general`",
        '[multiline](https://guide.example/ "Line 1\nUse `") then `https://docs.example #general`',
        "[wrapped](https://guide.example/\n'Use `') then `https://docs.example #general`",
      ].join("\n\n"),
      policy,
    });
    expect(backtickInLinkTitle.blocks).toEqual([
      {
        kind: "paragraph",
        children: [
          {
            kind: "external_link",
            href: "https://guide.example/",
            children: [{ kind: "text", text: "format" }],
          },
          { kind: "text", text: " (Use `) then " },
          { kind: "code", text: "https://docs.example #general" },
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "external_link",
            href: "https://guide.example/",
            children: [{ kind: "text", text: "parens" }],
          },
          { kind: "text", text: " (Use `) then " },
          { kind: "code", text: "https://docs.example #general" },
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "external_link",
            href: "https://guide.example/",
            children: [{ kind: "text", text: "multiline" }],
          },
          { kind: "text", text: " (Line 1\nUse `) then " },
          { kind: "code", text: "https://docs.example #general" },
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "external_link",
            href: "https://guide.example/",
            children: [{ kind: "text", text: "wrapped" }],
          },
          { kind: "text", text: " (Use `) then " },
          { kind: "code", text: "https://docs.example #general" },
        ],
      },
    ]);

    const escapedDestinations = parseRichText({
      text: [
        "[docs](https://example.com/a\\(b\\))",
        "[angle](<https://example.com/a\\>b>)",
        "[bad1](https://evil.example\\path)",
        "[bad2](https://evil.example\\\\path)",
        "[bad3](/w/alex/\\.\\./other)",
      ].join("\n"),
      policy,
    });
    const escapedDestLinks = collectInlines(escapedDestinations.blocks).filter(
      (n) => n.kind === "external_link" || n.kind === "workspace_link",
    );
    expect(escapedDestLinks).toEqual([
      {
        kind: "external_link",
        href: "https://example.com/a(b)",
        children: [{ kind: "text", text: "docs" }],
      },
      {
        kind: "external_link",
        href: "https://example.com/a%3Eb",
        children: [{ kind: "text", text: "angle" }],
      },
    ]);

    const unbalancedDestWithTitle = parseRichText({
      text: [
        '[docs](https://example.com/a(b "Title")',
        '[esc](https://example.com/a\\(b "Title")',
        '[balanced](https://example.com/a(b) "Title")',
      ].join("\n"),
      policy,
    });
    const unbalancedLinks = collectInlines(
      unbalancedDestWithTitle.blocks,
    ).filter((n) => n.kind === "external_link" || n.kind === "workspace_link");
    expect(
      unbalancedLinks.filter(
        (n) =>
          n.children.length === 1 &&
          n.children[0]?.kind === "text" &&
          n.children[0].text === "docs",
      ),
    ).toEqual([]);
    expect(
      unbalancedLinks.filter(
        (n) =>
          n.children.length === 1 &&
          n.children[0]?.kind === "text" &&
          (n.children[0].text === "esc" || n.children[0].text === "balanced"),
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://example.com/a(b",
        children: [{ kind: "text", text: "esc" }],
      },
      {
        kind: "external_link",
        href: "https://example.com/a(b)",
        children: [{ kind: "text", text: "balanced" }],
      },
    ]);

    const nestedExplicitLinks = parseRichText({
      text: "[See [the guide](https://docs.example)](https://portal.example)",
      policy,
    });
    expect(nestedExplicitLinks.blocks).toEqual([
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "[See " },
          {
            kind: "external_link",
            href: "https://docs.example/",
            children: [{ kind: "text", text: "the guide" }],
          },
          { kind: "text", text: "](" },
          {
            kind: "external_link",
            href: "https://portal.example/",
            children: [{ kind: "text", text: "https://portal.example" }],
            bare: true,
          },
          { kind: "text", text: ")" },
        ],
      },
    ]);
  });

  test("[control:rich-text-guest-isolation] fails closed on workspace origins in guest mode, allows Wikipedia /w/index.php, and neutralizes raw mention UUIDs in Guest View and Revisions", () => {
    const emptyOriginGuest = guestPolicy({ workspaceOrigins: [] });

    for (const workspaceTarget of [
      "https://app.nech.ai/w/alex/channels/general",
      "http://app.nech.ai/w/alex/channels/general",
      "https://app.nech.ai:8443/w/alex/channels/general",
      "https://app.nech.ai./w/alex/channels/general",
      "https://app.nech.ai/%77/alex/channels/general",
      "https://app.nech.ai/%57/alex/channels/general",
      "https://app.nech.ai//w/alex/channels/general",
      "https://app.nech.ai/w//alex/channels/general",
      "https://app.nech.ai/w/Alex/channels/general",
      "https://app.nech.ai/w/%ZZ/channels/general",
      "/w/alex/channels/general",
      "/%77/alex/channels/general",
      "https://custom-host.example/w/alex/channels/general",
      "https://custom-host.example//w/alex/channels/general",
    ]) {
      expect(resolveRichLink(workspaceTarget, emptyOriginGuest)).toEqual({
        kind: "withheld",
      });
    }

    const ssrGuestWithDefaults = guestPolicy({
      workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
      hasResolvedOrigin: false,
    });
    expect(
      resolveRichLink(
        "https://custom-corp.example/w/acme/channels/general",
        ssrGuestWithDefaults,
      ),
    ).toEqual({ kind: "withheld" });
    expect(
      resolveRichLink(
        "https://en.wikipedia.org/w/index.php?title=Nech",
        ssrGuestWithDefaults,
      ),
    ).toEqual({
      kind: "external",
      href: "https://en.wikipedia.org/w/index.php?title=Nech",
    });

    expect(resolveRichLink("//w/alex", emptyOriginGuest)).toEqual({
      kind: "refused",
    });
    expect(
      resolveRichLink(
        "https://en.wikipedia.org/w/index.php?title=Nech",
        emptyOriginGuest,
      ),
    ).toEqual({
      kind: "external",
      href: "https://en.wikipedia.org/w/index.php?title=Nech",
    });

    const guestMessage = [
      `Ping @[nech:p:${ALICE_ID}] and @[nech:p:${BOB_ID}] and \\@[nech:p:${BOB_ID}] and @\\[nech:p:${ALICE_ID}] and @[nech\\:p:${BOB_ID}] and **@**[nech:p:${ALICE_ID}] in #nech`,
      "[Secret](https://app.nech.ai/w/alex/channels/nech)",
      "https://app.nech.ai/w/alex/channels/nech",
      `[RawHref](https://example.com/?q=@[nech:p:${ALICE_ID}])`,
      `[EncHref](https://example.com/%40%5Bnech%3Ap%3A${ALICE_ID}%5D)`,
      `[HexHref](https://example.com/%6Eech%3Ap%3A${ALICE_ID})`,
      `[@\\[nech:p:${ALICE_ID}\\]](https://en.wikipedia.org/w/index.php?title=Nech)`,
      `https://example.com/?u=@[nech:p:${BOB_ID}]`,
      `\`@[nech:p:${ALICE_ID}]\``,
      `\`\`\`@[nech:p:${BOB_ID}]`,
      `@[nech:p:${ALICE_ID}]`,
      "```",
      "[Docs](https://en.wikipedia.org/w/index.php?title=Nech)",
    ].join("\n");

    const guestDoc = parseRichText({
      text: guestMessage,
      policy: guestPolicy({
        workspaceOrigins: [],
        plainMentionLabels: new Map([[ALICE_ID, "@Alice"]]),
      }),
    });

    const guestInlines = collectInlines(guestDoc.blocks);
    expect(
      guestInlines.filter(
        (n) =>
          n.kind === "workspace_link" ||
          n.kind === "channel_link" ||
          n.kind === "mention",
      ),
    ).toEqual([]);
    expect(guestInlines.filter((n) => n.kind === "external_link")).toEqual([
      {
        kind: "external_link",
        href: "https://en.wikipedia.org/w/index.php?title=Nech",
        children: [{ kind: "text", text: "@Alice" }],
      },
      {
        kind: "external_link",
        href: "https://en.wikipedia.org/w/index.php?title=Nech",
        children: [{ kind: "text", text: "Docs" }],
      },
    ]);
    const renderedGuestText = visibleTextOf(guestDoc);
    expect(renderedGuestText).toContain("@Alice");
    expect(renderedGuestText).toContain("@Participant");
    expect(renderedGuestText).not.toContain(ALICE_ID);
    expect(renderedGuestText).not.toContain(BOB_ID);
    expect(JSON.stringify(guestDoc)).not.toContain(ALICE_ID);
    expect(JSON.stringify(guestDoc)).not.toContain(BOB_ID);

    const guestBlankWithheld = parseRichText({
      text: "See [](/w/alex) and [   ](https://app.nech.ai/w/alex) now",
      policy: guestPolicy({ workspaceOrigins: [] }),
    });
    expect(
      collectInlines(guestBlankWithheld.blocks).filter(
        (n) =>
          n.kind === "external_link" ||
          n.kind === "workspace_link" ||
          n.kind === "channel_link",
      ),
    ).toEqual([]);
    expect(visibleTextOf(guestBlankWithheld)).toBe(
      "See /w/alex and https://app.nech.ai/w/alex now",
    );

    const revisionDoc = parseRichText({
      text: [
        `Updated @[nech:p:${ALICE_ID}] and @\\[nech:p:${BOB_ID}] in #nech`,
        `[Profile](https://example.com/?q=@[nech:p:${ALICE_ID}])`,
        `[Internal](/w/alex?q=@[nech:p:${BOB_ID}])`,
      ].join("\n"),
      policy: workspacePolicy({
        mentions: [],
        hideRawMentionIds: true,
        plainMentionLabels: new Map([[ALICE_ID, "@Alice"]]),
      }),
    });
    const revisionInlines = collectInlines(revisionDoc.blocks);
    expect(revisionInlines.filter((n) => n.kind === "mention")).toEqual([]);
    expect(revisionInlines.filter((n) => n.kind === "channel_link")).toEqual([
      {
        kind: "channel_link",
        href: "/w/alex/channels/nech",
        text: "#nech",
      },
    ]);
    expect(visibleTextOf(revisionDoc)).toContain(
      "Updated @Alice and @Participant in #nech",
    );
    expect(JSON.stringify(revisionDoc)).not.toContain(ALICE_ID);
    expect(JSON.stringify(revisionDoc)).not.toContain(BOB_ID);
  });

  test("[control:rich-text-mention-parity] links mentions only as a subset of scanInlineMentions spans and enforces Unicode boundaries on joined #channels", () => {
    const channelSamples = parseRichText({
      text: "Join #nech and #general, ignore #generalé, #nech\u0301, 𐐀#nech, foo#nech, #secret, #123, https://x.com/#nech, and `#nech`.",
      policy: workspacePolicy(),
    });
    const channelLinks = collectInlines(channelSamples.blocks).filter(
      (n) => n.kind === "channel_link",
    );
    expect(channelLinks).toEqual([
      { kind: "channel_link", href: "/w/alex/channels/nech", text: "#nech" },
      {
        kind: "channel_link",
        href: "/w/alex/channels/general",
        text: "#general",
      },
    ]);

    const insideLink = "[@bob](https://example.com) and @alice";
    const scan = scanInlineMentions([{ type: "text", text: insideLink }]);
    const atoms: RichMentionAtom[] = scan.spans.map((span) => ({
      start: span.start,
      end: span.end,
      label: span.token.kind === "handle" ? `@${span.token.handle}` : "@User",
      participantId:
        span.token.kind === "handle" && span.token.handle === "alice"
          ? ALICE_ID
          : BOB_ID,
    }));
    const doc = parseRichText({
      text: insideLink,
      policy: workspacePolicy({ mentions: atoms }),
    });
    const renderedIds = collectRenderedMentionIds([doc]);
    expect(Array.from(renderedIds)).toEqual([ALICE_ID]);
    expect(renderedIds.has(BOB_ID)).toBe(false);

    const overflowTable = "| a | b |\n| --- | --- |\n| a | x |@bob hi|";
    const overflowScan = scanInlineMentions([
      { type: "text", text: overflowTable },
    ]);
    const overflowAtoms: RichMentionAtom[] = overflowScan.spans.map((span) => ({
      start: span.start,
      end: span.end,
      label: "@bob",
      participantId: BOB_ID,
    }));
    const overflowDoc = parseRichText({
      text: overflowTable,
      policy: workspacePolicy({ mentions: overflowAtoms }),
    });
    expect(overflowDoc.blocks[0]).toEqual({
      kind: "table",
      align: [null, null],
      header: [[{ kind: "text", text: "a" }], [{ kind: "text", text: "b" }]],
      rows: [
        [
          [{ kind: "text", text: "a" }],
          [
            { kind: "text", text: "x |" },
            {
              kind: "mention",
              href: `/w/alex/agents?participantId=${BOB_ID}`,
              participantId: BOB_ID,
              text: "@bob",
              label: "@bob",
            },
            { kind: "text", text: " hi" },
          ],
        ],
      ],
    });

    const fragments = [
      "@alice ",
      "@bob ",
      "[@bob](https://example.com) ",
      "`@alice` ",
      "**@alice** ",
      "> @bob\n",
      "- @alice\n",
      "| @alice | @bob |\n| --- | --- |\n| @bob | @alice |\n",
      "| c1 | c2 |\n| --- | --- |\n| x | y |@bob tail|\n",
      "```\n@alice\n```\n",
      "#nech ",
      "https://example.com/@alice ",
    ];
    let seed = 1337;
    const nextInt = (max: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };

    for (let trial = 0; trial < 200; trial += 1) {
      let sample = "";
      const parts = 2 + nextInt(8);
      for (let p = 0; p < parts; p += 1) {
        sample += fragments[nextInt(fragments.length)] ?? "";
      }
      const scanned = scanInlineMentions([{ type: "text", text: sample }]);
      const allowedIds = new Set<string>();
      const trialAtoms: RichMentionAtom[] = scanned.spans.map((span) => {
        const id =
          span.token.kind === "handle" && span.token.handle === "alice"
            ? ALICE_ID
            : BOB_ID;
        allowedIds.add(id);
        return {
          start: span.start,
          end: span.end,
          label:
            span.token.kind === "handle" ? `@${span.token.handle}` : "@User",
          participantId: id,
        };
      });
      const parsed = parseRichText({
        text: sample,
        policy: workspacePolicy({ mentions: trialAtoms }),
      });
      const linked = collectRenderedMentionIds([parsed]);
      for (const id of linked) {
        expect(allowedIds.has(id)).toBe(true);
      }
      for (const node of collectInlines(parsed.blocks)) {
        if (node.kind === "mention") {
          expect(node.text).toBe(node.label);
        }
      }
    }
  });

  test("[control:rich-text-linear] parses adversarial 16k blocks quickly and enforces one shared 4000-node budget across 64 blocks", () => {
    const hostileCases: ReadonlyArray<{
      readonly text: string;
      readonly expectedMode: "rich" | "plain";
      readonly expectedText: string;
    }> = [
      {
        text: "https://[ ".repeat(1600),
        expectedMode: "rich",
        expectedText: "https://[ ".repeat(1600),
      },
      {
        text: "mailto: ".repeat(2000),
        expectedMode: "rich",
        expectedText: "mailto: ".repeat(2000),
      },
      {
        text: "https://a@ ".repeat(1450),
        expectedMode: "rich",
        expectedText: "https://a@ ".repeat(1450),
      },
      {
        text: "*[".repeat(4000) + "a" + "]*".repeat(4000),
        expectedMode: "plain",
        expectedText: "*[".repeat(4000) + "a" + "]*".repeat(4000),
      },
      {
        text: "| a | b |\n| --- | --- |\n" + "| x | y |\n".repeat(1500),
        expectedMode: "plain",
        expectedText: "| a | b |\n| --- | --- |\n" + "| x | y |\n".repeat(1500),
      },
      {
        text: "` " + "a".repeat(15990) + "`",
        expectedMode: "rich",
        expectedText: " " + "a".repeat(15990),
      },
    ];

    for (const hostile of hostileCases) {
      const started = performance.now();
      const doc = parseRichText({
        text: hostile.text,
        policy: workspacePolicy(),
      });
      const elapsedMs = performance.now() - started;
      expect(elapsedMs).toBeLessThan(100);
      expect(doc.mode).toBe(hostile.expectedMode);
      expect(doc.blocks).toHaveLength(1);
      expect(visibleTextOf(doc)).toBe(hostile.expectedText);
    }

    const blockText = "**a** ".repeat(40) + `@[nech:p:${ALICE_ID}]`;
    const inputs = Array.from({ length: 64 }, () => ({
      text: blockText,
      policy: guestPolicy({
        plainMentionLabels: new Map([[ALICE_ID, "@Alice"]]),
      }),
    }));
    const started = performance.now();
    const docs = parseRichMessageBlocks(inputs);
    const elapsedMs = performance.now() - started;

    expect(docs).toHaveLength(64);
    expect(elapsedMs).toBeLessThan(200);
    expect(docs[0]?.mode).toBe("rich");
    expect(docs.some((doc) => doc.mode === "plain")).toBe(true);
    for (const doc of docs) {
      expect(visibleTextOf(doc)).not.toContain(ALICE_ID);
    }
    const emptyListBudget = parseRichText({
      text: "- \n".repeat(4100),
      policy: workspacePolicy(),
    });
    expect(emptyListBudget.mode).toBe("plain");

    const emptyPipeTableBudget = parseRichText({
      text: "| a |\n| --- |\n" + "|\n".repeat(5000),
      policy: workspacePolicy(),
    });
    expect(emptyPipeTableBudget.mode).toBe("plain");

    const sixtyFourEmptyTables = parseRichMessageBlocks(
      Array.from({ length: 64 }, () => ({
        text: "| a |\n| --- |\n" + "|\n".repeat(70),
        policy: workspacePolicy(),
      })),
    );
    expect(sixtyFourEmptyTables.some((doc) => doc.mode === "plain")).toBe(true);
    const totalRichTableRows = sixtyFourEmptyTables.reduce(
      (sum, doc) =>
        sum +
        doc.blocks.reduce(
          (blockSum, block) =>
            blockSum + (block.kind === "table" ? block.rows.length : 0),
          0,
        ),
      0,
    );
    expect(totalRichTableRows).toBeLessThanOrEqual(2000);

    const sixtyFourBracketCodeBlocks = parseRichMessageBlocks(
      Array.from({ length: 64 }, () => ({
        text: "[`v`".repeat(40),
        policy: workspacePolicy(),
      })),
    );
    expect(
      sixtyFourBracketCodeBlocks.filter((doc) => doc.mode === "plain"),
    ).toHaveLength(15);
    const totalBracketCodeNodes = sixtyFourBracketCodeBlocks.reduce(
      (sum, doc) =>
        sum + (doc.mode === "rich" ? collectInlines(doc.blocks).length : 0),
      0,
    );
    expect(totalBracketCodeNodes).toBe(3920);
    expect(
      parseRichText({
        text: "[`v`".repeat(1999),
        policy: workspacePolicy(),
      }).mode,
    ).toBe("rich");
    expect(
      parseRichText({
        text: "[`v`".repeat(2000),
        policy: workspacePolicy(),
      }).mode,
    ).toBe("plain");

    const sixteenStars = "*".repeat(16);
    const sixtyFourStarRuns = parseRichMessageBlocks(
      Array.from({ length: 64 }, () => ({
        text: `${sixteenStars}a${sixteenStars} `.repeat(15),
        policy: workspacePolicy(),
      })),
    );
    expect(sixtyFourStarRuns.some((doc) => doc.mode === "plain")).toBe(true);
    const totalStarNodes = sixtyFourStarRuns.reduce(
      (sum, doc) =>
        sum + (doc.mode === "rich" ? collectInlines(doc.blocks).length : 0),
      0,
    );
    expect(totalStarNodes).toBeLessThanOrEqual(4000);

    const memberPlainFallback = parseRichText({
      text: `${"*x* ".repeat(1350)}\n\`\`\`\nnech:p:${ALICE_ID}\n\`\`\`\n@[nech:p:${BOB_ID}]`,
      policy: workspacePolicy(),
    });
    expect(memberPlainFallback.mode).toBe("plain");
    expect(visibleTextOf(memberPlainFallback)).toContain(`nech:p:${ALICE_ID}`);
    expect(visibleTextOf(memberPlainFallback)).toContain("@Participant");
    expect(visibleTextOf(memberPlainFallback)).not.toContain(BOB_ID);

    const depthEightFence = parseRichText({
      text: ["~~~js", "https://example.com #general", "~~~"]
        .map((line) => `${"> ".repeat(8)}${line}`)
        .join("\n"),
      policy: workspacePolicy(),
    });
    expect(depthEightFence.mode).toBe("rich");
    expect(
      collectInlines(depthEightFence.blocks).filter(
        (node) => node.kind === "external_link" || node.kind === "channel_link",
      ),
    ).toEqual([]);

    const depthNineQuoteFence = parseRichText({
      text: ["~~~js", "https://example.com #general", "~~~"]
        .map((line) => `${"> ".repeat(9)}${line}`)
        .join("\n"),
      policy: workspacePolicy(),
    });
    expect(depthNineQuoteFence.mode).toBe("plain");
    expect(
      collectInlines(depthNineQuoteFence.blocks).filter(
        (node) => node.kind === "external_link" || node.kind === "channel_link",
      ),
    ).toEqual([]);

    const depthNineListFence = parseRichText({
      text: [
        `${"- ".repeat(9)}~~~js`,
        `${"  ".repeat(9)}https://example.com #general`,
        `${"  ".repeat(9)}~~~`,
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(depthNineListFence.mode).toBe("plain");
    expect(
      collectInlines(depthNineListFence.blocks).filter(
        (node) => node.kind === "external_link" || node.kind === "channel_link",
      ),
    ).toEqual([]);

    const depthEightTableThenNineQuote = parseRichText({
      text: [
        `${"> ".repeat(8)}| a |`,
        `${"> ".repeat(8)}| - |`,
        `${"> ".repeat(9)}~~~js`,
        `${"> ".repeat(9)}https://example.com #general`,
        `${"> ".repeat(9)}~~~`,
      ].join("\n"),
      policy: workspacePolicy(),
    });
    expect(depthEightTableThenNineQuote.mode).toBe("plain");
    expect(
      collectInlines(depthEightTableThenNineQuote.blocks).filter(
        (node) => node.kind === "external_link" || node.kind === "channel_link",
      ),
    ).toEqual([]);

    const depthNineGuest = parseRichText({
      text: `${"> ".repeat(9)}@[nech:p:${ALICE_ID}] https://app.nech.ai/w/alex`,
      policy: guestPolicy({
        plainMentionLabels: new Map([[ALICE_ID, "@Alice"]]),
      }),
    });
    expect(depthNineGuest.mode).toBe("plain");
    expect(visibleTextOf(depthNineGuest)).toContain("@Alice");
    expect(visibleTextOf(depthNineGuest)).not.toContain(ALICE_ID);
    expect(
      collectInlines(depthNineGuest.blocks).filter(
        (node) =>
          node.kind === "external_link" || node.kind === "workspace_link",
      ),
    ).toEqual([]);

    const markDepthOf = (nodes: readonly RichInline[]): number => {
      let max = 0;
      for (const node of nodes) {
        switch (node.kind) {
          case "strong":
          case "emphasis":
          case "strikethrough":
            max = Math.max(max, 1 + markDepthOf(node.children));
            break;
          case "external_link":
          case "workspace_link":
            max = Math.max(max, markDepthOf(node.children));
            break;
          case "text":
          case "code":
          case "channel_link":
          case "mention":
          case "status":
            break;
          default: {
            const unhandled: never = node;
            return unhandled;
          }
        }
      }
      return max;
    };

    const markDepthEight = parseRichText({
      text: `${"*a ".repeat(8)}x${" a*".repeat(8)}`,
      policy: workspacePolicy(),
    });
    expect(markDepthEight.mode).toBe("rich");
    expect(markDepthOf(collectInlines(markDepthEight.blocks))).toBe(8);

    const markDepthSevenPlusLink = parseRichText({
      text: `${"*a ".repeat(7)}[**x**](/w/alex)${" a*".repeat(7)}`,
      policy: workspacePolicy(),
    });
    expect(markDepthSevenPlusLink.mode).toBe("rich");
    expect(markDepthOf(collectInlines(markDepthSevenPlusLink.blocks))).toBe(8);

    const markDepthNine = parseRichText({
      text: `${"*a ".repeat(9)}x${" a*".repeat(9)}`,
      policy: workspacePolicy(),
    });
    expect(markDepthNine.mode).toBe("plain");
    expect(markDepthOf(collectInlines(markDepthNine.blocks))).toBe(0);

    for (const activePolicy of [workspacePolicy(), guestPolicy()]) {
      const combinedMarkDepthNine = parseRichText({
        text: `${"*a ".repeat(8)}[**x**](/w/alex)${" a*".repeat(8)}`,
        policy: activePolicy,
      });
      expect(combinedMarkDepthNine.mode).toBe("plain");
      expect(markDepthOf(collectInlines(combinedMarkDepthNine.blocks))).toBe(0);
    }

    const innerLinkMarkDepthNine = parseRichText({
      text: `[${"*a ".repeat(9)}x${" a*".repeat(9)}](/w/alex)`,
      policy: workspacePolicy(),
    });
    expect(innerLinkMarkDepthNine.mode).toBe("plain");
    expect(
      collectInlines(innerLinkMarkDepthNine.blocks).filter(
        (node) => node.kind === "workspace_link",
      ),
    ).toEqual([]);

    const oversizedUrlCases = [
      `https://example.com/${"a".repeat(2029)} https://example.org`,
      `mailto:a@${"a".repeat(2036)}.com https://example.org`,
      `[x](https://example.com/${"a".repeat(2029)}) https://example.org`,
      `[x](/w/alex/${"a".repeat(2041)}) https://example.org`,
      `[x](<https://example.com/${"a".repeat(2029)}>) https://example.org`,
    ];
    for (const text of oversizedUrlCases) {
      const doc = parseRichText({ text, policy: workspacePolicy() });
      expect(doc.mode).toBe("plain");
      expect(
        collectInlines(doc.blocks).filter(
          (node) =>
            node.kind === "external_link" || node.kind === "workspace_link",
        ),
      ).toEqual([]);
    }

    const maxValidBareUrl = parseRichText({
      text: `https://example.com/${"a".repeat(2028)} https://example.org`,
      policy: workspacePolicy(),
    });
    expect(maxValidBareUrl.mode).toBe("rich");
    expect(
      collectInlines(maxValidBareUrl.blocks).filter(
        (node) => node.kind === "external_link",
      ),
    ).toHaveLength(2);

    const maxValidAngleLink = parseRichText({
      text: `[x](<https://example.com/${"a".repeat(2028)}>) https://example.org`,
      policy: workspacePolicy(),
    });
    expect(maxValidAngleLink.mode).toBe("rich");
    expect(
      collectInlines(maxValidAngleLink.blocks).filter(
        (node) => node.kind === "external_link",
      ),
    ).toHaveLength(2);

    const oversizedUrlInCode = parseRichText({
      text: `\`https://example.com/${"a".repeat(2029)}\` https://example.org`,
      policy: workspacePolicy(),
    });
    expect(oversizedUrlInCode.mode).toBe("rich");
    expect(
      collectInlines(oversizedUrlInCode.blocks).filter(
        (node) => node.kind === "external_link",
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://example.org/",
        children: [{ kind: "text", text: "https://example.org" }],
        bare: true,
      },
    ]);

    const dottedUrlBlock = "https://example.com/doc".padEnd(16000, ".");
    const dottedStarted = performance.now();
    const dottedDocs = parseRichMessageBlocks(
      Array.from({ length: 64 }, () => ({
        text: dottedUrlBlock,
        policy: workspacePolicy(),
      })),
    );
    const dottedElapsedMs = performance.now() - dottedStarted;
    expect(dottedElapsedMs).toBeLessThan(150);
    expect(dottedDocs).toHaveLength(64);
    expect(dottedDocs[0]?.mode).toBe("rich");
    expect(
      collectInlines(dottedDocs[0]?.blocks ?? []).filter(
        (node) => node.kind === "external_link",
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://example.com/doc",
        children: [{ kind: "text", text: "https://example.com/doc" }],
        bare: true,
      },
    ]);

    for (const spaceHeavyBlock of [
      `~~~js\nx${" ".repeat(15984)}y\n~~~`,
      `~~~js${" ".repeat(15984)}x\ny\n~~~`,
      `# ${"#".repeat(15980)}y`,
      `[${"https://".repeat(1999)}\\]`,
      `[${"https://\\*".repeat(1599)}\\]`,
      `[${"https://[]".repeat(1599)}\\]`,
      `https://a${".".repeat(1980)}b `.repeat(8),
      `[${"aa.".repeat(5000)}!](https://b.com)`,
    ]) {
      const startedAt = performance.now();
      const parsed = parseRichMessageBlocks(
        Array.from({ length: 64 }, () => ({
          text: spaceHeavyBlock,
          policy: workspacePolicy(),
        })),
      );
      expect(performance.now() - startedAt).toBeLessThan(150);
      expect(parsed).toHaveLength(64);
      expect(parsed[0]?.mode).toBe("rich");
    }

    const nestedBracketUrl = parseRichText({
      text: "[https://foo[https://bar.com]baz\\qux]",
      policy: workspacePolicy(),
    });
    expect(
      collectInlines(nestedBracketUrl.blocks).filter(
        (node) => node.kind === "external_link",
      ),
    ).toEqual([
      {
        kind: "external_link",
        href: "https://bar.com/",
        children: [{ kind: "text", text: "https://bar.com" }],
        bare: true,
      },
    ]);
  });

  test("[control:ce-smart-link-label] formats compact smart link labels while keeping exact hosts, http schemes, custom ports, and refusal safety", () => {
    expect(
      formatSmartLinkLabel("https://github.com/comonadhq/nech/pull/64"),
    ).toEqual({
      label: "github.com/comonadhq/nech#64",
      kind: "github_pr",
      compact: true,
    });
    expect(
      formatSmartLinkLabel("https://github.com/comonadhq/nech/issues/63"),
    ).toEqual({
      label: "github.com/comonadhq/nech#63",
      kind: "github_issue",
      compact: true,
    });
    expect(
      formatSmartLinkLabel(
        "https://github.com/comonadhq/nech/commit/d6dde30149ee8764b0feb0ec2bb58b85c989d915",
      ),
    ).toEqual({
      label: "github.com/comonadhq/nech@d6dde30",
      kind: "github_commit",
      compact: true,
    });
    expect(
      formatSmartLinkLabel(
        "https://gitlab.com/org/team/repo/-/merge_requests/12",
      ),
    ).toEqual({
      label: "gitlab.com/org/team/repo!12",
      kind: "gitlab_mr",
      compact: true,
    });
    expect(
      formatSmartLinkLabel("https://linear.app/comonad/issue/NECH-42/fix-feed"),
    ).toEqual({
      label: "linear.app/NECH-42",
      kind: "linear_issue",
      compact: true,
    });

    expect(
      formatSmartLinkLabel("http://github.com/comonadhq/nech/pull/64"),
    ).toEqual({
      label: "http://github.com/comonadhq/nech/pull/64",
      kind: "web",
      compact: false,
    });
    expect(
      formatSmartLinkLabel("https://github.com:8443/comonadhq/nech/issues/63"),
    ).toEqual({
      label: "github.com:8443/comonadhq/nech/issues/63",
      kind: "web",
      compact: true,
    });
    expect(
      formatSmartLinkLabel("https://github.com/comonadhq/nech/issues/63?tab=1"),
    ).toEqual({
      label: "github.com/comonadhq/nech/issues/63?tab=1",
      kind: "web",
      compact: true,
    });

    const punycode = formatSmartLinkLabel("https://bücher.example/docs/start");
    expect(punycode.label).toContain("xn--bcher-kva.example");
    expect(punycode.kind).toBe("web");

    const longHost = formatSmartLinkLabel(
      "https://accounts.google.com.session-verification.evil.example/login/step/1/token/abcdef123456",
    );
    expect(longHost.label).toContain(
      "accounts.google.com.session-verification.evil.example",
    );

    expect(formatSmartLinkLabel("mailto:info@bücher.example")).toEqual({
      label: "mailto:info@xn--bcher-kva.example",
      kind: "mailto",
      compact: false,
    });
    expect(formatSmartLinkLabel("javascript:alert(1)")).toEqual({
      label: "javascript:alert(1)",
      kind: "raw",
      compact: false,
    });
  });

  test("[control:ce-plain-preview] strips Markdown syntax, unsafe link schemes, and raw mention UUIDs across multi-block previews", () => {
    const bobId = "00000000-0000-4000-8000-000000000002";
    const unknownId = "00000000-0000-4000-8000-000000000099";
    const preview = toPlainMessagePreview({
      blocks: [
        {
          type: "text",
          text: [
            "## [DONE] Release summary",
            "> Shipped **bold** and `code` with [Docs](https://docs.nech.ai) and [bad](javascript:alert(1))",
            `- Ping @[nech:p:${bobId}] and @[nech:p:${unknownId}]`,
            "See https://github.com/comonadhq/nech/pull/64",
            "",
            "| Col | Val |",
            "| --- | --- |",
            "| Ok | 1 |",
          ].join("\n"),
        },
        {
          type: "text",
          text: "```ts\nconst x = 1;\n```",
        },
      ],
      mentions: [
        { participantId: bobId, displayName: "Bob Member", handle: "bob" },
      ],
      maxCodePoints: 240,
    });

    expect(preview).toBe(
      "[DONE] Release summary Shipped bold and code with Docs and bad Ping @bob and @Participant See github.com/comonadhq/nech#64 Col Val Ok 1 const x = 1;",
    );

    expect(
      toPlainMessagePreview({
        text: "Check [bad](javascript:alert(1)) and [angle](<javascript:alert(1)>) and `[bad](javascript:alert(1))` ok",
        maxCodePoints: 160,
      }),
    ).toBe("Check bad and angle and [bad](javascript:alert(1)) ok");

    expect(
      toPlainMessagePreview({
        text: "Check [**bad**](javascript:alert(1)) and [*it*](vbscript:msg) and [~~del~~](data:text/html,hi) and [`code`](javascript:alert(1)) and [**a** *b*](<file:///etc/passwd>) and **[**nested**](javascript:alert(1))** and `[bad](javascript:alert(1))`",
        maxCodePoints: 240,
      }),
    ).toBe(
      "Check bad and it and del and code and a b and nested and [bad](javascript:alert(1))",
    );

    expect(
      toPlainMessagePreview({
        text: "Keep `$$` and `$&` and `$'` literal in code",
        maxCodePoints: 160,
      }),
    ).toBe("Keep $$ and $& and $' literal in code");

    expect(
      toPlainMessagePreview({
        text: "Link [`[bad](javascript:alert(1))`](https://example.com) and [See `[bad](javascript:alert(1))`](https://example.com) ok",
        maxCodePoints: 160,
      }),
    ).toBe(
      "Link [bad](javascript:alert(1)) and See [bad](javascript:alert(1)) ok",
    );

    expect(
      toPlainMessagePreview({
        text: "Bare https://github.com/a/b/pull/1 vs explicit [https://github.com/a/b/pull/1](https://github.com/a/b/pull/1)",
        maxCodePoints: 160,
      }),
    ).toBe("Bare github.com/a/b#1 vs explicit https://github.com/a/b/pull/1");

    expect(
      toPlainMessagePreview({
        blocks: [
          { type: "redacted" },
          { type: "text", text: "must not appear" },
        ],
        maxCodePoints: 160,
      }),
    ).toBe("Message content redacted.");

    expect(
      toPlainMessagePreview({
        text: "😀".repeat(20),
        maxCodePoints: 10,
      }),
    ).toBe(`${"😀".repeat(9)}…`);

    const upperUuid = "00000000-0000-4000-8000-00000000AABB";
    const blankNameId = "00000000-0000-4000-8000-00000000ccdd";
    expect(
      toPlainMessagePreview({
        text: `Ping @[nech:p:${upperUuid}] and @[nech:p:${blankNameId}]`,
        mentions: [
          {
            participantId: upperUuid,
            displayName: "Alice",
            handle: "alice",
          },
          {
            participantId: blankNameId,
            displayName: "   ",
            handle: null,
          },
        ],
        maxCodePoints: 160,
      }),
    ).toBe("Ping @alice and @Participant");
  });
});
