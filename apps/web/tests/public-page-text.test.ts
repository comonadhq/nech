import { describe, expect, test } from "bun:test";
import type {
  Block,
  Change,
  PublicDocument,
} from "../src/content/public-document";
import type { PublicPage } from "../src/lib/public-page/page";
import {
  documentMarkdown,
  pageMarkdown,
} from "../src/lib/public-page/page-markdown";
import { writeInline, writeProse } from "../src/lib/public-page/prose-markdown";
import {
  readDocument,
  readLine,
  type Inline,
  type LinkTarget,
  type ProseBlock,
  type ReadDocument,
} from "../src/lib/public-page/read";
import { SAMPLE_MARKDOWN, SAMPLE_RECORD } from "./sample-record";

function recordOf(blocks: PublicDocument["blocks"]): PublicDocument {
  return {
    family: "docs",
    label: "Sample",
    title: "Sample",
    metaTitle: "Sample | Nech",
    description: "A record for the tests.",
    blocks,
  };
}

const MCP_NOTE = "/updates/remote-mcp-oauth-dcr-cimd";

const LINE_FIELDS: readonly (readonly [
  string,
  (line: string) => PublicDocument,
])[] = [
  ["the lead", (line) => ({ ...recordOf([]), lead: line })],
  ["a fact of the page", (line) => ({ ...recordOf([]), facts: [line] })],
  ["the text", (line) => recordOf([{ kind: "prose", markdown: line }])],
  [
    "the term of a row",
    (line) => recordOf([{ kind: "rows", rows: [{ term: line, detail: "D" }] }]),
  ],
  [
    "the detail of a row",
    (line) => recordOf([{ kind: "rows", rows: [{ term: "T", detail: line }] }]),
  ],
  [
    "a fact of a row",
    (line) =>
      recordOf([
        { kind: "rows", rows: [{ term: "T", detail: "D", facts: [line] }] },
      ]),
  ],
  [
    "the title of a step",
    (line) =>
      recordOf([
        { kind: "steps", agent: "claude", steps: [{ title: line, body: "B" }] },
      ]),
  ],
  [
    "the body of a step",
    (line) =>
      recordOf([
        { kind: "steps", agent: "claude", steps: [{ title: "T", body: line }] },
      ]),
  ],
  ["the title of a change", (line) => recordOf([changeWith({ title: line })])],
  ["the text of a change", (line) => recordOf([changeWith({ text: line })])],
  ["a point of a change", (line) => recordOf([changeWith({ points: [line] })])],
  [
    "the text of a source",
    (line) =>
      recordOf([{ kind: "sources", sources: [{ mark: "S1", text: line }] }]),
  ],
];

function changeWith(change: Partial<Change>): Block {
  return {
    kind: "changelog",
    days: [
      {
        date: "2026-12-22",
        changes: [
          {
            id: "a-change",
            label: "New",
            title: "Title",
            text: "Text",
            pullRequest: 60,
            ...change,
          },
        ],
      },
    ],
  };
}

const withSource = (document: PublicDocument): PublicDocument => ({
  ...document,
  blocks: [
    ...document.blocks,
    { kind: "prose", markdown: "## Sources" },
    { kind: "sources", sources: [{ mark: "N1", text: "A page" }] },
  ],
});

const read = (markdown: string): ReadDocument =>
  readDocument(recordOf([{ kind: "prose", markdown }]));

function sourceAddress(target: LinkTarget): string {
  switch (target.kind) {
    case "web":
      return target.href;
    case "section":
      return `#${target.id}`;
    case "page":
      return target.section === null
        ? target.path
        : `${target.path}#${target.section}`;
    default:
      return target satisfies never;
  }
}

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  "plain",
  "snake_case",
  "_edge_",
  "*star*",
  "a*b",
  "`tick",
  "back\\slash",
  "1.",
  "2)",
  "-",
  "+",
  ">",
  "#",
  "##",
  "[x]",
  "(y)",
  "~~gone~~",
  "a|b",
  "A&B",
  "5 < 6",
  "<id>",
  "naïve’s",
];

const TARGETS: readonly LinkTarget[] = [
  { kind: "page", path: "/docs/mcp", section: null },
  { kind: "page", path: "/docs/mcp", section: "tools" },
  { kind: "section", id: "tools" },
  { kind: "web", href: "https://example.com/a_(b)?c=1" },
  { kind: "web", href: "mailto:support@nech.ai" },
];

function proseGenerator(random: () => number) {
  const count = (most: number) => 1 + Math.floor(random() * most);
  const pick = <T>(items: readonly T[], fallback: T): T =>
    items[Math.floor(random() * items.length)] ?? fallback;
  const many = <T>(most: number, make: () => T): readonly T[] =>
    Array.from({ length: count(most) }, make);
  const words = () => many(3, () => pick(WORDS, "plain")).join(" ");

  const inlines = (depth: number): readonly Inline[] =>
    many(3, (): Inline => {
      const kind = pick(["code", "strong", "emphasis", "link"], "code");
      switch (kind) {
        case "strong":
        case "emphasis":
          return depth === 0
            ? { kind: "code", text: words() }
            : { kind, children: [{ kind: "text", text: words() }] };
        case "link":
          return {
            kind: "link",
            target: pick(TARGETS, { kind: "section", id: "tools" }),
            children: [{ kind: "text", text: "a label" }],
          };
        default:
          return { kind: "code", text: words() };
      }
    }).flatMap((node): readonly Inline[] => [
      { kind: "text", text: `${words()} ` },
      node,
      { kind: "text", text: ` ${words()} ` },
    ]);

  const joined = (nodes: readonly Inline[]): readonly Inline[] => {
    const out: Inline[] = [];
    for (const node of nodes) {
      const last = out.at(-1);
      if (node.kind === "text" && last?.kind === "text")
        out[out.length - 1] = { kind: "text", text: last.text + node.text };
      else out.push(node);
    }
    const end = out.at(-1);
    if (end?.kind === "text")
      out[out.length - 1] = { kind: "text", text: end.text.trimEnd() };
    return out;
  };

  const line = () => joined(inlines(1));
  const paragraph = (): ProseBlock => ({ kind: "paragraph", children: line() });
  const list = (depth: number): ProseBlock => ({
    kind: "list",
    start: pick([null, 1, 3], null),
    items: many(3, () =>
      depth > 0 && random() < 0.4
        ? [paragraph(), list(depth - 1)]
        : [paragraph()],
    ),
  });
  const table = (): ProseBlock => {
    const columns = count(3) + 1;
    const row = () => Array.from({ length: columns }, line);
    return {
      kind: "table",
      align: Array.from({ length: columns }, () =>
        pick(["left", "center", "right", null] as const, null),
      ),
      header: row(),
      rows: many(2, row),
    };
  };

  return (): readonly ProseBlock[] =>
    many(4, () => {
      const kind = pick(["paragraph", "quote", "table"], "paragraph");
      if (kind === "quote")
        return { kind, blocks: [paragraph(), list(1)] } as const;
      return kind === "table" ? table() : paragraph();
    }).flatMap((block, index) => (index === 0 ? [block, list(2)] : [block]));
}

describe("[control:public-one-record] one text for two readers", () => {
  test("each kind of block has its text in the Markdown", () => {
    const [text] = documentMarkdown({
      path: "/docs/security",
      document: SAMPLE_RECORD,
    }).split("\n\n## Recipes\n\n");
    expect(text).toBe(SAMPLE_MARKDOWN);
  });

  test("a reference has its schemas only in the full file, and names the response that it leaves to OpenAPI", () => {
    const page: PublicPage = {
      path: "/docs/mcp",
      updated: "2026-12-24",
      document: recordOf([
        {
          kind: "reference",
          markdown: "index",
          entries: [
            {
              id: "ask_agent",
              name: "ask_agent",
              access: "knowledge:write",
              summary: "Ask one question.",
              schema: {
                kind: "inline",
                value: { type: "object" },
                leftToOpenApi: ["200"],
              },
            },
          ],
        },
      ]),
    };
    const textOf = (markdown: string) =>
      markdown.slice(markdown.indexOf("Last updated"));
    expect(textOf(pageMarkdown(page))).toBe(`Last updated: 24 December 2026

Each schema is in the full file: https://nech.ai/docs/mcp/full.md

- \`ask_agent\` (knowledge:write): Ask one question.
`);
    expect(textOf(pageMarkdown(page, "full")))
      .toBe(`Last updated: 24 December 2026

### ask_agent

Required access: knowledge:write

Ask one question.

The schema of the \`200\` response is long. Read it in the [OpenAPI file](https://api.nech.ai/openapi.json).

\`\`\`json ask_agent
{
  "type": "object"
}
\`\`\`
`);
  });

  test("[control:public-markdown-round-trip] written prose reads back as the same tree", () => {
    const random = seededRandom(20261224);
    const nextProse = proseGenerator(random);
    for (let round = 0; round < 300; round += 1) {
      const blocks = nextProse();
      const { opening } = read(writeProse(blocks, sourceAddress));
      expect(opening).toEqual([{ kind: "prose", blocks }]);
    }
  });

  test("[control:public-markdown-round-trip] a link reads as its target, and code stays as it is", () => {
    const line =
      "See [tools](/docs/mcp#tools), [below](#more), [Slack](https://slack.com/), https://a.example/b, support@nech.ai and `[x](/y) <id> a@b.co`.";
    expect(readLine(line)).toEqual([
      { kind: "text", text: "See " },
      {
        kind: "link",
        target: { kind: "page", path: "/docs/mcp", section: "tools" },
        children: [{ kind: "text", text: "tools" }],
      },
      { kind: "text", text: ", " },
      {
        kind: "link",
        target: { kind: "section", id: "more" },
        children: [{ kind: "text", text: "below" }],
      },
      { kind: "text", text: ", " },
      {
        kind: "link",
        target: { kind: "web", href: "https://slack.com/" },
        children: [{ kind: "text", text: "Slack" }],
      },
      { kind: "text", text: ", " },
      {
        kind: "link",
        target: { kind: "web", href: "https://a.example/b" },
        children: [{ kind: "text", text: "https://a.example/b" }],
      },
      { kind: "text", text: ", " },
      {
        kind: "link",
        target: { kind: "web", href: "mailto:support@nech.ai" },
        children: [{ kind: "text", text: "support@nech.ai" }],
      },
      { kind: "text", text: " and " },
      { kind: "code", text: "[x](/y) <id> a@b.co" },
      { kind: "text", text: "." },
    ]);
    expect(writeInline(readLine(line), sourceAddress)).toBe(line);
  });

  test.each([
    ["a placeholder outside code", "Open /w/<slug>/agents", "in code"],
    ["a full link to this site", "[Terms](https://nech.ai/terms)", "path"],
    ["an address that is no link", "[a](docs/mcp)", "refused the address"],
    ["a text over the parser limit", "a *b* ".repeat(3000), "gave up"],
    ["a title inside the text", "# Title", "Use ## for a section"],
    ["a fence inside the text", "```bash\nls\n```", "code block of the record"],
    ["two sections with one id", "## One\n\n## One", "Two parts have the id"],
    ["a mark with no source", "Fact [N2]", "No source has the mark N2"],
  ])("a record refuses %s", (_name, markdown, message) => {
    expect(() =>
      readDocument(
        recordOf([
          { kind: "prose", markdown },
          { kind: "sources", sources: [{ mark: "N1", text: "A page" }] },
        ]),
      ),
    ).toThrow(message);
  });

  test.each([
    [
      "in the label of a link",
      "[Fact [N1]](https://example.com/a)",
      "after the link",
    ],
    ["in a bracket with another mark", "Fact [N1, N1].", "in its own bracket"],
  ])("a record refuses a source mark %s", (_name, line, message) => {
    const document = withSource(recordOf([{ kind: "prose", markdown: line }]));
    expect(() => readDocument(document)).toThrow(message);
  });

  test("a record refuses a source whose mark no text can name", () => {
    const sources = [{ mark: "n1", text: "A page" }];
    expect(() =>
      readDocument(recordOf([{ kind: "sources", sources }])),
    ).toThrow("Write the mark n1 as one capital letter and a number");
  });

  test.each<[string, PublicDocument["blocks"], string]>([
    [
      "two lists that show the same first note of a topic",
      [
        { kind: "pages", look: "rows", paths: [MCP_NOTE] },
        { kind: "pages", look: "rows", paths: [MCP_NOTE] },
      ],
      "topic-mcp-and-auth",
    ],
    [
      "a heading in a quote with the id of a heading in a list",
      [{ kind: "prose", markdown: "> ### Limits\n\n- One\n\n  ### Limits" }],
      "limits",
    ],
    [
      "a step with the id of a section",
      [
        { kind: "prose", markdown: "## Check it" },
        {
          kind: "steps",
          agent: "claude",
          steps: [{ title: "Check it", body: "Run it." }],
        },
      ],
      "check-it",
    ],
  ])("a record refuses %s", (_name, blocks, id) => {
    expect(() => readDocument(recordOf(blocks))).toThrow(
      `Two parts have the id ${id}`,
    );
  });

  test.each<[string, Block, string]>([
    [
      "a section with the id of the page text",
      { kind: "prose", markdown: "## Text" },
      "text",
    ],
    [
      "a change with the id of a group in the footer",
      changeWith({ id: "footer-docs" }),
      "footer-docs",
    ],
  ])("a record refuses %s and says who has the id", (_name, block, id) => {
    expect(() => readDocument(recordOf([block]))).toThrow(
      `The page frame uses the id ${id}. Give this part another title or id`,
    );
  });

  test("tiles have no topic id, so they can stand next to the list of the same notes", () => {
    const document = recordOf([
      { kind: "pages", look: "rows", paths: [MCP_NOTE] },
      { kind: "pages", look: "tiles", paths: [MCP_NOTE] },
    ]);
    expect(readDocument(document).opening).toHaveLength(2);
  });

  test.each(LINE_FIELDS)(
    "a source mark in %s needs a source of the same page",
    (_name, documentWith) => {
      expect(() => readDocument(documentWith("Fact [N1]"))).toThrow(
        "No source has the mark N1",
      );
      expect(
        JSON.stringify(readDocument(withSource(documentWith("Fact [N1]")))),
      ).toContain('{"kind":"citation","mark":"N1"}');
    },
  );

  test.each(LINE_FIELDS)(
    "a link to a workspace of the app is refused in %s",
    (_name, documentWith) => {
      for (const line of [
        "[Open it](https://app.nech.ai/w/acme/settings)",
        "Open https://app.nech.ai/w/acme now",
      ])
        expect(() => readDocument(documentWith(line))).toThrow(
          "A public page cannot link to a workspace: https://app.nech.ai/w/acme",
        );
    },
  );

  test.each([
    ["Write to support@nech.ai.", "support@nech.ai"],
    ["Use privacy@nech.ai: we answer.", "privacy@nech.ai"],
    ["Run git clone git@github.com:comonadhq/nech.git", undefined],
    ["Install next@16.5.0-canary.next", undefined],
  ])("%s links to %s", (line, address) => {
    const links = readLine(line).filter(({ kind }) => kind === "link");
    expect(links).toEqual(
      address === undefined
        ? []
        : [
            {
              kind: "link",
              target: { kind: "web", href: `mailto:${address}` },
              children: [{ kind: "text", text: address }],
            },
          ],
    );
  });

  test("a record refuses a block that follows the changelog with no section of its own", () => {
    const [changelog] = SAMPLE_RECORD.blocks.filter(
      ({ kind }) => kind === "changelog",
    );
    if (changelog === undefined) throw new Error("Add a changelog to it");
    const older = (markdown: string) =>
      readDocument(recordOf([changelog, { kind: "prose", markdown }]));
    expect(older("## Older\n\nMore.").sections.map(({ id }) => id)).toEqual([
      "22-december-2026",
      "older",
    ]);
    expect(() => older("More.")).toThrow("Start a section");
  });

  test("a section can keep an earlier id, and a wrong title for it fails", () => {
    const blocks = [{ kind: "prose", markdown: "## The `nech` tool" }] as const;
    const withId = (title: string) =>
      readDocument({ ...recordOf(blocks), headingIds: { [title]: "old-id" } });
    expect(withId("The nech tool").sections).toMatchObject([
      { id: "old-id", title: "The nech tool" },
    ]);
    for (const id of ["old-id", "text"])
      expect(() =>
        readDocument({ ...recordOf(blocks), headingIds: { "The tool": id } }),
      ).toThrow("No heading has the title The tool");
  });
});
