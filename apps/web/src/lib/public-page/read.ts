import {
  DEFAULT_WORKSPACE_ORIGINS,
  NECH_WEBSITE_URL,
  parseRichText,
  resolveRichLink,
  type RichAlign,
  type RichBlock,
  type RichCodeSpan,
  type RichInline,
  type RichMark,
  type RichPhrase,
  type RichTextRun,
} from "@nech/contracts";
import type {
  Block,
  Change,
  IsoDate,
  PublicDocument,
} from "../../content/public-document";
import { SELF_MADE_RECIPE_GROUPS, type AgentGuideStep } from "../agent-guides";
import { longDate } from "./dates";
import { FRAME_IDS, headingId, recipeId, sourceId } from "./ids";
import { pageEntries, type PageEntry } from "./page-entry";

export type LinkTarget =
  | {
      readonly kind: "page";
      readonly path: string;
      readonly section: string | null;
    }
  | { readonly kind: "section"; readonly id: string }
  | { readonly kind: "web"; readonly href: string };

export type Inline =
  | RichTextRun
  | RichCodeSpan
  | RichMark<Inline>
  | {
      readonly kind: "link";
      readonly target: LinkTarget;
      readonly children: readonly RichPhrase[];
    }
  | { readonly kind: "citation"; readonly mark: string };

export type Line = readonly Inline[];

export interface Heading {
  readonly id: string;
  readonly title: string;
  readonly heading: Line;
}

export type ProseBlock =
  | { readonly kind: "paragraph"; readonly children: Line }
  | ({ readonly kind: "subheading" } & Heading)
  | { readonly kind: "quote"; readonly blocks: readonly ProseBlock[] }
  | {
      readonly kind: "list";
      readonly start: number | null;
      readonly items: readonly (readonly ProseBlock[])[];
    }
  | {
      readonly kind: "table";
      readonly align: readonly RichAlign[];
      readonly header: readonly Line[];
      readonly rows: readonly (readonly Line[])[];
    };

export interface ReadRow {
  readonly term: Line;
  readonly detail: Line;
  readonly facts: readonly Line[];
}

type ReadStep = Heading &
  Pick<AgentGuideStep, "codeSample"> & { readonly body: Line };

export interface ReadSource {
  readonly mark: string;
  readonly text: Line;
}

export type ReadChange = Pick<Change, "id" | "label" | "pullRequest"> & {
  readonly title: Line;
  readonly text: Line;
  readonly points: readonly Line[];
};

type BlockOf<Kind extends Block["kind"]> = Extract<
  Block,
  { readonly kind: Kind }
>;

export type Part =
  | { readonly kind: "prose"; readonly blocks: readonly ProseBlock[] }
  | { readonly kind: "answer"; readonly blocks: readonly ProseBlock[] }
  | { readonly kind: "rows"; readonly rows: readonly ReadRow[] }
  | (Pick<BlockOf<"pages">, "kind" | "look"> & {
      readonly entries: readonly PageEntry[];
    })
  | (Pick<BlockOf<"steps">, "kind" | "agent"> & {
      readonly steps: readonly ReadStep[];
    })
  | { readonly kind: "sources"; readonly sources: readonly ReadSource[] }
  | BlockOf<"code" | "recipes" | "reference">;

interface NumberedTitle {
  readonly number: string;
  readonly title: string;
}

type TextSection = Heading & {
  readonly kind: "text";
  readonly numbered: NumberedTitle | null;
  readonly parts: readonly Part[];
};

export type DaySection = Heading & {
  readonly kind: "day";
  readonly date: IsoDate;
  readonly changes: readonly ReadChange[];
};

export type Section = TextSection | DaySection;

export interface ReadDocument {
  readonly lead: Line | null;
  readonly facts: readonly Line[];
  readonly opening: readonly Part[];
  readonly sections: readonly Section[];
}

interface Context {
  readonly marks: ReadonlySet<string>;
  readonly headingIds: Readonly<Record<string, string>>;
}

export const SHORT_ANSWER = {
  id: "short-answer",
  title: "Short answer",
} as const;

const USED_BY_THE_FRAME: ReadonlySet<string> = new Set(FRAME_IDS);

const SECTION_LINK = "https://section.invalid/#";
const SITE = `${NECH_WEBSITE_URL}/`;
const POLICY = {
  allowInternalWorkspaceLinks: false,
  workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
} as const;
const NO_CONTEXT: Context = { marks: new Set(), headingIds: {} };

const CODE_OR_TEXT = /\\[\s\S]|(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|`+|[^`\\]+/g;
const BARE_TAG = /<[a-z/!?]/i;
const WEB_ADDRESS = /https?:\/\/[^\s)\]]+/gi;
const NUMBERED_TITLE = /^(\d+)\. (.+)$/;
const SOURCE_MARK = /^[A-Z]\d+$/;
const BRACKET_WITH_MARK = /\[[A-Z]\d+\]/;
const BRACKET_WITH_MARKS = /\[[A-Z]\d+(?:[,; ]+[A-Z]\d+)+\]/;
const MARK_OR_EMAIL =
  /\[([A-Z]\d+)\]|([\w.+-]+@(?:[a-z][\w-]*\.)+[a-z]{2,})(?![\w-]|[:/.]\w)/g;

function outsideCode(
  markdown: string,
  change: (text: string) => string,
): string {
  return markdown.replace(CODE_OR_TEXT, (piece) =>
    piece.startsWith("`") ? piece : change(piece),
  );
}

function withFullLinks(text: string): string {
  if (BARE_TAG.test(text))
    throw new Error(`Put the placeholder in code: ${text}`);
  if (text.includes(`](${NECH_WEBSITE_URL}`))
    throw new Error(
      `Write a link to this site as a path from the root: ${text}`,
    );
  for (const [address] of text.matchAll(WEB_ADDRESS))
    if (resolveRichLink(address, POLICY).kind === "withheld")
      throw new Error(`A public page cannot link to a workspace: ${address}`);
  return text
    .replaceAll("](/", `](${SITE}`)
    .replaceAll("](#", `](${SECTION_LINK}`);
}

function parse(markdown: string): readonly RichBlock[] {
  const { mode, blocks } = parseRichText({
    text: outsideCode(markdown, withFullLinks),
    policy: POLICY,
  });
  if (mode === "plain")
    throw new Error(`The parser gave up on ${markdown.slice(0, 80)}`);
  return blocks;
}

function linkTarget(href: string): LinkTarget {
  if (href.startsWith(SECTION_LINK))
    return { kind: "section", id: href.slice(SECTION_LINK.length) };
  if (!href.startsWith(SITE)) return { kind: "web", href };
  const [path = "", section = null] = href
    .slice(NECH_WEBSITE_URL.length)
    .split("#");
  return { kind: "page", path, section };
}

function readText(text: string, { marks }: Context): readonly Inline[] {
  if (text.includes("]("))
    throw new Error(`The parser refused the address of a link: ${text}`);
  if (BRACKET_WITH_MARKS.test(text))
    throw new Error(`Write each source mark in its own bracket: ${text}`);
  const nodes: Inline[] = [];
  let read = 0;
  const readUpTo = (end: number) => {
    if (end > read) nodes.push({ kind: "text", text: text.slice(read, end) });
  };
  for (const match of text.matchAll(MARK_OR_EMAIL)) {
    const [whole, mark, email] = match;
    if (mark !== undefined && !marks.has(mark))
      throw new Error(`No source has the mark ${mark}`);
    readUpTo(match.index);
    read = match.index + whole.length;
    if (mark !== undefined) nodes.push({ kind: "citation", mark });
    if (email !== undefined)
      nodes.push({
        kind: "link",
        target: { kind: "web", href: `mailto:${email}` },
        children: [{ kind: "text", text: email }],
      });
  }
  readUpTo(text.length);
  return nodes;
}

function readInlines(
  inlines: readonly RichInline[],
  context: Context,
): readonly Inline[] {
  return inlines.flatMap((inline): readonly Inline[] => {
    switch (inline.kind) {
      case "text":
        return readText(inline.text.replaceAll("\n", " "), context);
      case "code":
        return [inline];
      case "strong":
      case "emphasis":
      case "strikethrough":
        return [
          {
            kind: inline.kind,
            children: readInlines(inline.children, context),
          },
        ];
      case "external_link":
        if (BRACKET_WITH_MARK.test(plainText(inline.children)))
          throw new Error(
            `Write the source mark after the link: ${plainText(inline.children)}`,
          );
        return [
          inline.bare === true
            ? {
                kind: "link",
                target: { kind: "web", href: inline.href },
                children: [{ kind: "text", text: inline.href }],
              }
            : {
                kind: "link",
                target: linkTarget(inline.href),
                children: inline.children,
              },
        ];
      case "workspace_link":
      case "channel_link":
      case "mention":
      case "status":
        throw new Error(`A public page cannot hold a ${inline.kind}`);
      default:
        return inline satisfies never;
    }
  });
}

export function plainText(inlines: readonly Inline[]): string {
  return inlines
    .map((inline): string => {
      switch (inline.kind) {
        case "text":
        case "code":
          return inline.text;
        case "citation":
          return `[${inline.mark}]`;
        case "strong":
        case "emphasis":
        case "strikethrough":
        case "link":
          return plainText(inline.children);
        default:
          return inline satisfies never;
      }
    })
    .join("");
}

function readHeading(
  children: readonly RichInline[],
  context: Context,
): Heading {
  const heading = readInlines(children, context);
  const title = plainText(heading);
  return { heading, title, id: context.headingIds[title] ?? headingId(title) };
}

function readNumber(whole: string): NumberedTitle | null {
  const [, number, title] = NUMBERED_TITLE.exec(whole) ?? [];
  return number === undefined || title === undefined ? null : { number, title };
}

function readBlock(block: RichBlock, context: Context): ProseBlock {
  switch (block.kind) {
    case "paragraph":
      return {
        kind: "paragraph",
        children: readInlines(block.children, context),
      };
    case "heading":
      if (block.level !== 3)
        throw new Error("Use ## for a section and ### for a part of it");
      return { kind: "subheading", ...readHeading(block.children, context) };
    case "quote":
      return {
        kind: "quote",
        blocks: block.blocks.map((inner) => readBlock(inner, context)),
      };
    case "list":
      return {
        kind: "list",
        start: block.start,
        items: block.items.map((item) =>
          item.map((inner) => readBlock(inner, context)),
        ),
      };
    case "table":
      return {
        kind: "table",
        align: block.align,
        header: block.header.map((cell) => readInlines(cell, context)),
        rows: block.rows.map((row) =>
          row.map((cell) => readInlines(cell, context)),
        ),
      };
    case "code_block":
      throw new Error("Use a code block of the record in place of a fence");
    case "rule":
      throw new Error("Use a section in place of a rule");
    default:
      return block satisfies never;
  }
}

export function readLine(markdown: string, context = NO_CONTEXT): Line {
  const [block, ...others] = parse(markdown);
  if (block?.kind !== "paragraph" || others.length > 0)
    throw new Error(`Expected one paragraph: ${markdown}`);
  return readInlines(block.children, context);
}

function readPart(
  block: BlockOf<Exclude<Block["kind"], "prose" | "changelog">>,
  line: (markdown: string) => Line,
): Part {
  switch (block.kind) {
    case "rows":
      return {
        kind: "rows",
        rows: block.rows.map(({ term, detail, facts = [] }) => ({
          term: line(term),
          detail: line(detail),
          facts: facts.map(line),
        })),
      };
    case "pages":
      return {
        kind: "pages",
        look: block.look,
        entries: pageEntries(block.paths),
      };
    case "steps":
      return {
        ...block,
        steps: block.steps.map(({ title: text, body, codeSample }) => {
          const heading = line(text);
          const title = plainText(heading);
          return {
            id: headingId(title),
            title,
            heading,
            body: body === "" ? [] : line(body),
            codeSample,
          };
        }),
      };
    case "sources":
      return {
        kind: "sources",
        sources: block.sources.map(({ mark, text }) => {
          if (!SOURCE_MARK.test(mark))
            throw new Error(
              `Write the mark ${mark} as one capital letter and a number`,
            );
          return { mark, text: line(text) };
        }),
      };
    case "code":
    case "recipes":
    case "reference":
      return block;
    default:
      return block satisfies never;
  }
}

function headingIdsIn(blocks: readonly ProseBlock[]): readonly string[] {
  return blocks.flatMap((block): readonly string[] => {
    switch (block.kind) {
      case "subheading":
        return [block.id];
      case "quote":
        return headingIdsIn(block.blocks);
      case "list":
        return block.items.flatMap(headingIdsIn);
      case "paragraph":
      case "table":
        return [];
      default:
        return block satisfies never;
    }
  });
}

function anchorsOf(part: Part): readonly string[] {
  switch (part.kind) {
    case "prose":
      return headingIdsIn(part.blocks);
    case "answer":
      return [SHORT_ANSWER.id, ...headingIdsIn(part.blocks)];
    case "steps":
      return part.steps.map(({ id }) => id);
    case "sources":
      return part.sources.map(({ mark }) => sourceId(mark));
    case "reference":
      return part.entries.map(({ id }) => id);
    case "pages":
      return part.look === "tiles"
        ? []
        : part.entries.flatMap(({ id }) => (id === null ? [] : [id]));
    case "recipes":
      return SELF_MADE_RECIPE_GROUPS.map(({ id }) => recipeId(id));
    case "code":
    case "rows":
      return [];
    default:
      return part satisfies never;
  }
}

function checkAnchors(
  { opening, sections }: Pick<ReadDocument, "opening" | "sections">,
  headingIds: Context["headingIds"],
): void {
  const anchors = new Set<string>();
  for (const id of [
    ...opening.flatMap(anchorsOf),
    ...sections.flatMap((section) => [
      section.id,
      ...(section.kind === "day"
        ? section.changes.map(({ id }) => id)
        : section.parts.flatMap(anchorsOf)),
    ]),
  ]) {
    if (USED_BY_THE_FRAME.has(id))
      throw new Error(
        `The page frame uses the id ${id}. Give this part another title or id`,
      );
    if (anchors.has(id)) throw new Error(`Two parts have the id ${id}`);
    anchors.add(id);
  }
  for (const [title, id] of Object.entries(headingIds))
    if (!anchors.has(id)) throw new Error(`No heading has the title ${title}`);
}

export function readDocument(document: PublicDocument): ReadDocument {
  const context: Context = {
    marks: new Set(
      document.blocks.flatMap((block) =>
        block.kind === "sources" ? block.sources.map(({ mark }) => mark) : [],
      ),
    ),
    headingIds: document.headingIds ?? {},
  };
  const line = (markdown: string) => readLine(markdown, context);
  const opening: Part[] = [];
  const sections: (DaySection | (TextSection & { readonly parts: Part[] }))[] =
    [];
  const addPart = (part: Part) => {
    const section = sections.at(-1);
    if (section?.kind === "day")
      throw new Error("Start a section with ## after the changelog");
    (section?.parts ?? opening).push(part);
  };

  if (document.family === "post" && document.answer !== undefined)
    addPart({
      kind: "answer",
      blocks: parse(document.answer).map((block) => readBlock(block, context)),
    });

  for (const block of document.blocks) {
    if (block.kind === "changelog") {
      for (const { date, changes } of block.days) {
        const title = longDate(date);
        sections.push({
          kind: "day",
          id: headingId(title),
          title,
          heading: [{ kind: "text", text: title }],
          date,
          changes: changes.map((change) => ({
            ...change,
            title: line(change.title),
            text: line(change.text),
            points: (change.points ?? []).map(line),
          })),
        });
      }
      continue;
    }
    if (block.kind !== "prose") {
      addPart(readPart(block, line));
      continue;
    }
    let prose: ProseBlock[] = [];
    const closeProse = () => {
      if (prose.length > 0) addPart({ kind: "prose", blocks: prose });
      prose = [];
    };
    for (const node of parse(block.markdown)) {
      if (node.kind === "heading" && node.level === 2) {
        closeProse();
        const heading = readHeading(node.children, context);
        sections.push({
          kind: "text",
          ...heading,
          numbered: readNumber(heading.title),
          parts: [],
        });
      } else prose.push(readBlock(node, context));
    }
    closeProse();
  }
  checkAnchors({ opening, sections }, context.headingIds);
  return {
    lead: document.lead === undefined ? null : line(document.lead),
    facts: [
      ...(document.family === "guide" ? [document.category] : []),
      ...(document.facts ?? []),
    ].map(line),
    opening,
    sections,
  };
}
