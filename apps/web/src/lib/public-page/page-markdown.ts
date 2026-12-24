import { NECH_MCP_URL, NECH_WEBSITE_URL } from "@nech/contracts";
import type {
  IsoDate,
  PublicDocument,
  ReferenceEntry,
  RouteOperation,
} from "../../content/public-document";
import type { PublicPath } from "../../content/public-paths";
import { PUBLIC_PATHS } from "../../content/registry";
import { NOTES_AUTHOR } from "../../content/updates";
import { recipeSamples, SELF_MADE_RECIPE_GROUPS } from "../agent-guides";
import { SOURCE_URL } from "../links";
import { longDate, pageDates } from "./dates";
import type { PublicPage } from "./page";
import type { PageEntry } from "./page-entry";
import { codeFence, writeInline, writeProse } from "./prose-markdown";
import {
  operationLine,
  parameterRows,
  partLabel,
  routeParts,
  schemaCode,
  schemaNote,
} from "./reference";
import {
  readDocument,
  readLine,
  SHORT_ANSWER,
  type Line,
  type LinkTarget,
  type Part,
  type ReadChange,
  type ReadRow,
} from "./read";

type ReferenceDetail = "index" | "full";

const WORDS_PER_MINUTE = 220;

const KNOWN_PATHS: ReadonlyMap<string, PublicPath> = new Map(
  PUBLIC_PATHS.map((path) => [path, path]),
);

export function markdownPath(path: PublicPath): string {
  return path === "/" ? "/index.md" : `${path}.md`;
}

export function markdownAddress(path: PublicPath): string {
  return `${NECH_WEBSITE_URL}${markdownPath(path)}`;
}

export function fullMarkdownAddress(path: PublicPath): string {
  return markdownAddress(path).replace(/\.md$/, "/full.md");
}

export function pullRequestUrl(pullRequest: number): string {
  return `${SOURCE_URL}/pull/${pullRequest}`;
}

export function hasFullFile(document: PublicDocument): boolean {
  return document.blocks.some(
    (block) =>
      block.kind === "reference" &&
      block.markdown === "index" &&
      block.entries.every(({ schema }) => schema.kind === "inline"),
  );
}

function summaryLine({
  route,
  summary,
}: Pick<ReferenceEntry, "route" | "summary">): string {
  return [...(route === undefined ? [] : [`\`${route}\``]), summary]
    .filter(Boolean)
    .join(". ");
}

function indexLine(entry: ReferenceEntry): string {
  const { name, access, schema } = entry;
  const summary = summaryLine(entry);
  const target =
    schema.kind === "page"
      ? `[\`${name}\`](${markdownAddress(schema.path)})`
      : `\`${name}\``;
  return `- ${target} (${access})${summary === "" ? "" : `: ${summary}`}`;
}

function entryLine({ path, name, summary, facts }: PageEntry): string {
  return [
    `- [${name}](${markdownAddress(path)}): ${summary}`,
    ...(facts.length === 0 ? [] : [facts.join("; ")]),
  ].join("\n  ");
}

function pageWriter(path: PublicPath, detail: ReferenceDetail | null) {
  const addressOf = (target: LinkTarget): string => {
    switch (target.kind) {
      case "web":
        return target.href;
      case "section":
        return `${markdownAddress(path)}#${target.id}`;
      case "page": {
        const known = KNOWN_PATHS.get(target.path);
        const address =
          known === undefined
            ? `${NECH_WEBSITE_URL}${target.path}`
            : markdownAddress(known);
        return target.section === null
          ? address
          : `${address}#${target.section}`;
      }
      default:
        return target satisfies never;
    }
  };
  const line = (nodes: Line) => writeInline(nodes, addressOf);

  const writeRow = ({ term, detail: text, facts }: ReadRow) =>
    [`- **${line(term)}**`, line(text), ...facts.map(line)].join("\n  ");

  const writeRoute = (operation: RouteOperation): readonly string[] => {
    const parameters = parameterRows(operation);
    return [
      line(operationLine(operation)),
      ...(parameters.length === 0
        ? []
        : ["Parameters:", parameters.map(writeRow).join("\n")]),
    ];
  };

  const fullEntry = (entry: ReferenceEntry): string => {
    const { name, access, schema } = entry;
    if (schema.kind === "page") return indexLine(entry);
    const summary = summaryLine(entry);
    const note = schemaNote(schema.leftToOpenApi);
    return [
      `### ${name}`,
      `Required access: ${access}`,
      ...(summary === "" ? [] : [summary]),
      ...(schema.kind === "operation" ? writeRoute(schema.value) : []),
      ...(note === null ? [] : [line(readLine(note))]),
      ...(schema.kind === "operation"
        ? routeParts(schema.value).flatMap(({ title, detail: text, value }) => [
            `**${title}** ${text}`,
            codeFence(schemaCode(value), "json", partLabel(title, name)),
          ])
        : [codeFence(schemaCode(schema.value), "json", name)]),
    ].join("\n\n");
  };

  const writeChange = ({
    title,
    label,
    text,
    points,
    pullRequest,
  }: ReadChange) =>
    [
      `### ${line(title)}`,
      line(text),
      ...(points.length === 0
        ? []
        : [points.map((point) => `- ${line(point)}`).join("\n")]),
      `${label}. [Pull request #${pullRequest}](${pullRequestUrl(pullRequest)})`,
    ].join("\n\n");

  const writeRecipes = () =>
    SELF_MADE_RECIPE_GROUPS.map((group) =>
      [
        `### ${group.title}`,
        line(readLine(group.summary)),
        group.endpointSummary
          .split(" · ")
          .map((endpoint) => `- \`${endpoint}\``)
          .join("\n"),
        line(readLine(group.authNote)),
        ...recipeSamples(group).map(({ label, language, code }) =>
          codeFence(code, language, label),
        ),
      ].join("\n\n"),
    ).join("\n\n");

  const writePart = (part: Part): string => {
    switch (part.kind) {
      case "prose":
        return writeProse(part.blocks, addressOf);
      case "answer":
        return `> **${SHORT_ANSWER.title}**\n>\n${writeProse([{ kind: "quote", blocks: part.blocks }], addressOf)}`;
      case "code":
        return codeFence(part.code, part.language, part.label);
      case "rows":
        return part.rows.map(writeRow).join("\n");
      case "pages":
        return part.entries
          .map((entry) =>
            part.look === "tiles"
              ? `- [${entry.document.label}](${markdownAddress(entry.path)})`
              : entryLine(entry),
          )
          .join("\n");
      case "steps":
        return part.steps
          .map(({ heading, body, codeSample }, index) =>
            [
              `### Step ${index + 1}. ${line(heading)}`,
              line(body),
              ...(codeSample === undefined
                ? []
                : [
                    codeFence(
                      codeSample.code,
                      codeSample.language,
                      codeSample.label,
                    ),
                  ]),
            ].join("\n\n"),
          )
          .join("\n\n");
      case "recipes":
        return writeRecipes();
      case "sources":
        return part.sources
          .map(({ mark, text }) => `- [${mark}] ${line(text)}`)
          .join("\n");
      case "reference":
        return (detail ?? part.markdown) === "index"
          ? part.entries.map(indexLine).join("\n")
          : part.entries.map(fullEntry).join("\n\n");
      default:
        return part satisfies never;
    }
  };

  return { line, writeChange, writePart };
}

export function documentMarkdown(
  { path, document }: Pick<PublicPage, "path" | "document">,
  detail: ReferenceDetail | null = null,
): string {
  const { lead, facts, opening, sections } = readDocument(document);
  const { line, writeChange, writePart } = pageWriter(path, detail);
  return [
    ...(lead === null ? [] : [line(lead)]),
    ...(facts.length === 0
      ? []
      : [facts.map((fact) => `- ${line(fact)}`).join("\n")]),
    ...opening.map(writePart),
    ...sections.flatMap((section) => [
      `## ${line(section.heading)}`,
      ...(section.kind === "day"
        ? section.changes.map(writeChange)
        : section.parts.map(writePart)),
    ]),
  ].join("\n\n");
}

export function readingMinutes(
  page: Pick<PublicPage, "path" | "document">,
): number {
  const words = documentMarkdown(page).split(/\s+/).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

function dateLine(document: PublicDocument, updated: IsoDate): string {
  const line = pageDates(document, updated)
    .map(({ label, date }) => `${label}: ${longDate(date)}`)
    .join(". ");
  return document.family === "post"
    ? `By [${NOTES_AUTHOR.name}](${markdownAddress(NOTES_AUTHOR.path)}), ${NOTES_AUTHOR.role}. ${line}. Topic: ${document.topic}`
    : line;
}

export function pageMarkdown(
  { path, document, updated }: PublicPage,
  detail: ReferenceDetail | null = null,
): string {
  const { family, title, description } = document;
  return `${[
    [
      "---",
      `title: ${JSON.stringify(title)}`,
      `description: ${JSON.stringify(description)}`,
      `url: ${NECH_WEBSITE_URL}${path}`,
      `last_updated: ${updated}`,
      "---",
    ].join("\n"),
    ...(family === "legal"
      ? []
      : [
          `> For agents: the MCP server is at ${NECH_MCP_URL}. Index of all pages: ${NECH_WEBSITE_URL}/llms.txt`,
        ]),
    `# ${title}`,
    dateLine(document, updated),
    ...(detail === null && hasFullFile(document)
      ? [`Each schema is in the full file: ${fullMarkdownAddress(path)}`]
      : []),
    documentMarkdown({ path, document }, detail),
  ].join("\n\n")}\n`;
}
