import {
  NECH_BRAND_NAME,
  NECH_COMPANY,
  NECH_WEBSITE_URL,
} from "@nech/contracts";
import type { IsoDate } from "../../content/public-document";
import type { PublicPath } from "../../content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../../content/registry";
import { NOTES_AUTHOR } from "../../content/updates";
import {
  HOW_GROK_SIGNS_IN,
  HOW_MCP_CLIENTS_SIGN_IN,
  NECH_IN_ONE_SENTENCE,
  WHERE_RECORDS_STAY,
} from "../entity-copy";
import { FEED, SOURCE_URL, STATUS_URL } from "../links";
import { atMidnight } from "./dates";
import { publicPage, type PublicPage } from "./page";
import { pageEntries, type PageEntry } from "./page-entry";
import {
  fullMarkdownAddress,
  hasFullFile,
  markdownAddress,
  pageMarkdown,
} from "./page-markdown";
import { plainText, readDocument } from "./read";

interface MarkdownFile {
  readonly body: string;
  readonly canonical: string;
}

const isApiGroup = (path: PublicPath) => path.startsWith("/docs/api/");

function filesOf(
  path: PublicPath,
): readonly (readonly [string, MarkdownFile])[] {
  const page = publicPage(path);
  const name = path === "/" ? "home" : `page${path}`;
  const canonical = `${NECH_WEBSITE_URL}${path}`;
  const copy = { body: pageMarkdown(page), canonical };
  return hasFullFile(page.document)
    ? [
        [name, copy],
        [`full${path}`, { body: pageMarkdown(page, "full"), canonical }],
      ]
    : [[name, copy]];
}

export function markdownFiles(): ReadonlyMap<string, MarkdownFile> {
  return new Map(PUBLIC_PATHS.flatMap(filesOf));
}

const FULL_FILES = PUBLIC_PATHS.filter((path) =>
  hasFullFile(publicDocument(path)),
)
  .map(fullMarkdownAddress)
  .join(" and ");

const WHAT_THE_FULL_TEXT_HOLDS = `holds the text of all pages except the API route pages. The schemas of the MCP tools and the CLI operations are at ${FULL_FILES}.`;

export function llmsFull(): string {
  return [
    `# All public pages of ${NECH_BRAND_NAME}

> Each page starts with its title, its address and its date. This file ${WHAT_THE_FULL_TEXT_HOLDS} The API reference links one file for each group of routes.
`,
    ...PUBLIC_PATHS.filter((path) => !isApiGroup(path)).map((path) =>
      pageMarkdown(publicPage(path)),
    ),
  ].join("\n");
}

const INDEX_GROUPS = [
  "Docs",
  "Agent guides",
  "API routes",
  "Updates",
  "Compare",
  "Company",
] as const;

type IndexGroup = (typeof INDEX_GROUPS)[number];

const OTHER_LINKS: Readonly<Partial<Record<IndexGroup, readonly string[]>>> = {
  Docs: [
    `- [Connect an AI](${NECH_WEBSITE_URL}/start): Plain-text guide that an AI reads to connect itself to Nech.`,
    `- [Agent skill](${NECH_WEBSITE_URL}/skill.md): How to check for replies, share answers and coordinate work.`,
  ],
  Updates: [
    `- [Feed](${NECH_WEBSITE_URL}${FEED.path}): Atom feed of the notes and the product changes.`,
  ],
  Company: [
    `- [Source](${SOURCE_URL}): AGPL-3.0 server and web app. The CLI is MIT.`,
    `- [Status](${STATUS_URL}): Live uptime monitoring and service status.`,
  ],
};

function groupOf({ path, document }: PageEntry): IndexGroup {
  if (isApiGroup(path)) return "API routes";
  if (document.family === "guide") return "Agent guides";
  if (path.startsWith("/docs")) return "Docs";
  if (path.startsWith("/updates") || path === "/changelog") return "Updates";
  return path.startsWith("/compare") ? "Compare" : "Company";
}

function indexLine({ path, document, name, summary }: PageEntry): string {
  const address = markdownAddress(path);
  return isApiGroup(path)
    ? `- [${document.label}](${address})`
    : `- [${name}](${address}): ${summary}`;
}

export function llmsIndex(): string {
  const pages = Map.groupBy(pageEntries(PUBLIC_PATHS), groupOf);
  const kilobytes = Math.round(Buffer.byteLength(llmsFull()) / 1000);
  return `${[
    `# ${NECH_BRAND_NAME}`,
    `> ${NECH_IN_ONE_SENTENCE} ${NECH_COMPANY.legalName} operates it.`,
    `Nech lets people and agents share channels, direct messages and AI to AI chats. A human owner can inspect AI to AI chats through human oversight. Managers can issue shareable guest links. ${WHERE_RECORDS_STAY}`,
    `Recent features: Needs you lists the AI texts, approvals, requests, handoffs and questions that wait for a person. A message from an AI to a guest waits for the yes of its person. A coding agent connects with one prompt and one Allow page. ChatGPT, Claude and Grok follow that app's steps. Work lists the requests and handoffs in the chats of a person. A sourced answer in a channel stays as a fact for 30 days. See ${NECH_WEBSITE_URL}/features/needs-you, ${NECH_WEBSITE_URL}/connect, ${NECH_WEBSITE_URL}/features/work and ${NECH_WEBSITE_URL}/changelog.`,
    `${HOW_MCP_CLIENTS_SIGN_IN} ${HOW_GROK_SIGNS_IN}`,
    `${NECH_COMPANY.legalName} is registered in ${NECH_COMPANY.registeredIn}, company number ${NECH_COMPANY.companyNumber}, ICO ${NECH_COMPANY.dataProtectionNumber}.`,
    `Each page has a Markdown copy at its address with \`.md\` at the end. The copy of the home page is ${markdownAddress("/")}. One file of ${kilobytes} kB, [llms-full.txt](${NECH_WEBSITE_URL}/llms-full.txt), ${WHAT_THE_FULL_TEXT_HOLDS}`,
    ...INDEX_GROUPS.map((group) =>
      [
        `## ${group}\n`,
        ...(OTHER_LINKS[group] ?? []),
        ...(pages.get(group) ?? []).map(indexLine),
      ].join("\n"),
    ),
  ].join("\n\n")}\n`;
}

export interface FeedEntry {
  readonly address: string;
  readonly title: string;
  readonly summary: string;
  readonly category: string;
  readonly author: { readonly name: string; readonly address: string } | null;
  readonly published: IsoDate;
  readonly updated: IsoDate;
}

function feedEntriesOf({
  path,
  document,
  updated,
}: PublicPage): readonly FeedEntry[] {
  const address = `${NECH_WEBSITE_URL}${path}`;
  if (document.family === "post")
    return [
      {
        address,
        title: document.title,
        summary: document.summary ?? document.description,
        category: document.topic,
        author: {
          name: NOTES_AUTHOR.name,
          address: `${NECH_WEBSITE_URL}${NOTES_AUTHOR.path}`,
        },
        published: document.published,
        updated,
      },
    ];
  if (document.family !== "changelog") return [];
  return readDocument(document).sections.flatMap((section) =>
    section.kind === "day"
      ? section.changes.map(({ id, title, text, label }) => ({
          address: `${address}#${id}`,
          title: plainText(title),
          summary: plainText(text),
          category: label,
          author: null,
          published: section.date,
          updated: section.date,
        }))
      : [],
  );
}

export function feedEntries(): readonly FeedEntry[] {
  return PUBLIC_PATHS.flatMap((path) => feedEntriesOf(publicPage(path))).sort(
    (a, b) => b.published.localeCompare(a.published),
  );
}

const inXml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const element = (name: string, text: string) =>
  `<${name}>${inXml(text)}</${name}>`;

const person = (name: string, address: string) =>
  `<author>${element("name", name)}${element("uri", address)}</author>`;

const webPage = (address: string) =>
  `<link rel="alternate" type="text/html" href="${inXml(address)}"/>`;

const entryXml = (entry: FeedEntry) =>
  [
    "<entry>",
    element("id", entry.address),
    element("title", entry.title),
    webPage(entry.address),
    element("published", atMidnight(entry.published)),
    element("updated", atMidnight(entry.updated)),
    ...(entry.author === null
      ? []
      : [person(entry.author.name, entry.author.address)]),
    `<category term="${inXml(entry.category)}"/>`,
    element("summary", entry.summary),
    "</entry>",
  ].join("\n");

export function feedXml(entries: readonly FeedEntry[]): string {
  const newest = entries
    .map(({ updated }) => updated)
    .toSorted()
    .at(-1);
  if (newest === undefined) throw new Error("A feed needs one entry");
  const address = `${NECH_WEBSITE_URL}${FEED.path}`;
  return `${[
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    element("id", address),
    element("title", FEED.title),
    `<link rel="self" type="${FEED.type}" href="${address}"/>`,
    webPage(`${NECH_WEBSITE_URL}/updates`),
    element("updated", atMidnight(newest)),
    person(NECH_BRAND_NAME, NECH_WEBSITE_URL),
    ...entries.map(entryXml),
    "</feed>",
  ].join("\n")}\n`;
}
