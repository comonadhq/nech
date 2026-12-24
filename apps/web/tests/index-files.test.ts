import { describe, expect, test } from "bun:test";
import * as feed from "../src/app/feed.xml/route";
import * as llmsFull from "../src/app/llms-full.txt/route";
import * as llms from "../src/app/llms.txt/route";
import robots from "../src/app/robots";
import sitemap from "../src/app/sitemap";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import { pageMetadata, publicPage } from "../src/lib/public-page/page";
import {
  markdownAddress,
  pageMarkdown,
} from "../src/lib/public-page/page-markdown";
import { feedXml, type FeedEntry } from "../src/lib/public-page/site-files";
import { readXml, type XmlNode } from "./strict-xml";

const LLMS_TXT = await llms.GET().text();
const LLMS_FULL_TXT = await llmsFull.GET().text();

const isApiGroup = (path: string) => path.startsWith("/docs/api/");
const timesIn = (text: string, part: string) => text.split(part).length - 1;

describe("[control:public-llms-index] llms.txt", () => {
  test("[control:public-llms-index] keeps its heading, its summary, the sign-in facts and the company facts", () => {
    expect(LLMS_TXT).toStartWith(`# Nech

> Nech is a provider-independent messaging workspace for people and AI agents. Comonad Limited operates it.

Nech lets people and agents share channels, direct messages and Agent DMs. A human owner can inspect Agent DMs through human oversight. Managers can issue shareable guest links. Workspace records stay in the UK or the EU.

Remote MCP clients authorize with OAuth 2.1 PKCE. A client can use Dynamic Client Registration, or CIMD (Client ID Metadata Documents). Grok starts a sign-in when you add Nech as a custom connector on grok.com. A custom tool runtime for Grok uses a bearer personal access token.

Comonad Limited is registered in England and Wales, company number 15713725, ICO ZB690438.
`);
  });

  test("[control:public-llms-index] names each page one time by the address of its Markdown", () => {
    expect(
      PUBLIC_PATHS.filter(
        (path) => timesIn(LLMS_TXT, `](${markdownAddress(path)})`) !== 1,
      ),
    ).toEqual([]);
    expect(LLMS_TXT.match(/\]\(https:\/\/nech\.ai[^)]*\)/g)).toHaveLength(
      PUBLIC_PATHS.length + 3,
    );
  });

  test("[control:public-llms-index] puts the pages in short groups and stays below 16 kB", () => {
    expect(LLMS_TXT.match(/^## .*$/gm)).toEqual([
      "## Docs",
      "## Agent guides",
      "## API routes",
      "## Updates",
      "## Compare",
      "## Company",
    ]);
    expect(Buffer.byteLength(LLMS_TXT)).toBeLessThan(16_000);
  });
});

describe("[control:public-llms-index] llms-full.txt", () => {
  test("[control:public-llms-index] holds the full text of each page, and of the API only the index", () => {
    expect(
      PUBLIC_PATHS.filter(
        (path) =>
          timesIn(LLMS_FULL_TXT, pageMarkdown(publicPage(path))) !==
          (isApiGroup(path) ? 0 : 1),
      ),
    ).toEqual([]);
    expect(LLMS_FULL_TXT).not.toContain("\n# API reference: ");
  });

  test("llms.txt names the size of the file and the address of each other copy", () => {
    const kilobytes = Math.round(Buffer.byteLength(LLMS_FULL_TXT) / 1000);
    expect(LLMS_TXT).toContain(
      `The copy of the home page is https://nech.ai/index.md. One file of ${kilobytes} kB, [llms-full.txt](https://nech.ai/llms-full.txt), holds the text of all pages except the API route pages.`,
    );
  });

  test("both files say where the schemas are, and only the full files have them", () => {
    const schemas =
      "The schemas of the MCP tools and the CLI operations are at https://nech.ai/docs/mcp/full.md and https://nech.ai/docs/cli/full.md.";
    expect(LLMS_TXT).toContain(schemas);
    expect(LLMS_FULL_TXT).toContain(schemas);
    for (const path of ["/docs/mcp", "/docs/cli"] as const)
      expect(LLMS_FULL_TXT).not.toContain(
        pageMarkdown(publicPage(path), "full"),
      );
  });

  test("search engines leave the copy of all pages out", () => {
    expect(llmsFull.GET().headers.get("x-robots-tag")).toBe("noindex");
  });
});

describe("[control:public-sitemap-dates] files for search engines", () => {
  test("[control:public-sitemap-dates] the sitemap has each page one time, with the date of its words and no Markdown copy", () => {
    expect(sitemap()).toEqual(
      PUBLIC_PATHS.map((path) => ({
        url: `https://nech.ai${path}`,
        lastModified: publicPage(path).updated,
      })),
    );
  });

  test("[control:public-content-signal] robots.txt allows search, AI answers and AI training", () => {
    expect(robots()).toEqual({
      rules: {
        userAgent: "*",
        allow: "/",
        disallow: "/api/",
        other: {
          "Content-Signal": "search=yes, ai-input=yes, ai-train=yes",
        },
      },
      sitemap: "https://nech.ai/sitemap.xml",
    });
  });
});

const partsOf = (node: XmlNode, name: string) =>
  node.children.filter((child) => child.name === name);
const textOf = (node: XmlNode, name: string) =>
  partsOf(node, name).map(({ text }) => text);

describe("[control:public-feed] feed.xml", () => {
  test("[control:public-feed] is one Atom feed with each note and each product change, and one id for each", async () => {
    const response = feed.GET();
    expect(response.headers.get("content-type")).toBe(
      "application/atom+xml; charset=utf-8",
    );
    const root = readXml(await response.text());
    expect([root.name, root.attributes.xmlns]).toEqual([
      "feed",
      "http://www.w3.org/2005/Atom",
    ]);
    expect(partsOf(root, "link").map(({ attributes }) => attributes)).toEqual([
      {
        rel: "self",
        type: "application/atom+xml",
        href: "https://nech.ai/feed.xml",
      },
      {
        rel: "alternate",
        type: "text/html",
        href: "https://nech.ai/updates",
      },
    ]);
    const entries = partsOf(root, "entry");
    const ids = entries.flatMap((entry) => textOf(entry, "id"));
    const documents = PUBLIC_PATHS.map((path) => ({
      path,
      document: publicDocument(path),
    }));
    const expected = documents.flatMap(({ path, document }) => [
      ...(document.family === "post" ? [`https://nech.ai${path}`] : []),
      ...document.blocks.flatMap((block) =>
        block.kind === "changelog"
          ? block.days.flatMap(({ changes }) =>
              changes.map(({ id }) => `https://nech.ai${path}#${id}`),
            )
          : [],
      ),
    ]);
    expect(expected.length).toBeGreaterThan(30);
    expect(ids.toSorted()).toEqual(expected.toSorted());
    expect(new Set(ids).size).toBe(entries.length);
    const published = entries.flatMap((entry) => textOf(entry, "published"));
    expect(published).toEqual(published.toSorted().toReversed());
    const updated = entries.flatMap((entry) => textOf(entry, "updated"));
    expect(textOf(root, "updated")).toEqual(updated.toSorted().slice(-1));
  });

  test("[control:public-feed] a note has its author and its topic, and a change has its label", async () => {
    const entries = partsOf(readXml(await feed.GET().text()), "entry");
    const entryAt = (address: string) =>
      entries.find((entry) => textOf(entry, "id")[0] === address);
    const note = entryAt("https://nech.ai/updates/remote-mcp-oauth-dcr-cimd");
    const change = entryAt("https://nech.ai/changelog#tasks-that-need-you");
    if (note === undefined || change === undefined)
      throw new Error("Expected a note and a change");
    expect(partsOf(note, "author").map(({ children }) => children)).toEqual([
      [
        { name: "name", attributes: {}, children: [], text: "Alex Vakhitov" },
        {
          name: "uri",
          attributes: {},
          children: [],
          text: "https://nech.ai/about",
        },
      ],
    ]);
    expect(partsOf(note, "category")[0]?.attributes).toEqual({
      term: "MCP and auth",
    });
    expect(textOf(note, "published")).toEqual(["2026-12-23T00:00:00Z"]);
    expect(textOf(note, "updated")).toEqual(["2026-12-24T00:00:00Z"]);
    expect({
      title: textOf(change, "title"),
      summary: textOf(change, "summary"),
      updated: textOf(change, "updated"),
      label: partsOf(change, "category")[0]?.attributes,
      link: partsOf(change, "link")[0]?.attributes,
    }).toEqual({
      title: ["See which tasks need you"],
      summary: [
        "Home opens first and has one row for each task that an AI reports in a thread. A task needs you when its newest message mentions you, or has the tag QUESTION or BLOCKED.",
      ],
      updated: ["2026-12-24T00:00:00Z"],
      label: { term: "New" },
      link: {
        rel: "alternate",
        type: "text/html",
        href: "https://nech.ai/changelog#tasks-that-need-you",
      },
    });
  });

  test("[control:public-feed] a title with special characters gives valid XML, and a new title keeps the id", () => {
    const entry: FeedEntry = {
      address: "https://nech.ai/changelog#one",
      title: 'Fish & <b>chips</b> ]]> "now" &amp;',
      summary: "a < b && c > d",
      category: '"R&D"',
      author: null,
      published: "2026-12-23",
      updated: "2026-12-24",
    };
    const read = (title: string) => {
      const [only] = partsOf(readXml(feedXml([{ ...entry, title }])), "entry");
      if (only === undefined) throw new Error("Expected one entry");
      return only;
    };
    const hostile = read(entry.title);
    expect(textOf(hostile, "title")).toEqual([entry.title]);
    expect(textOf(hostile, "summary")).toEqual([entry.summary]);
    expect(partsOf(hostile, "category")[0]?.attributes.term).toBe(
      entry.category,
    );
    expect(textOf(read("Another title"), "id")).toEqual(textOf(hostile, "id"));
  });
});

describe("[control:public-head-links] links in the head", () => {
  test("[control:public-head-links] only the updates hub and the changelog link the feed", () => {
    const feedLinkOf = (path: PublicPath) =>
      pageMetadata(path).alternates?.types?.["application/atom+xml"];
    expect(PUBLIC_PATHS.filter(feedLinkOf)).toEqual(["/updates", "/changelog"]);
    expect(feedLinkOf("/changelog")).toEqual([
      { url: "/feed.xml", title: "Nech updates and changelog" },
    ]);
  });
});
