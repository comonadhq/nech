import { parseRichMessageBlocks, type RichTextDocument } from "./rich-text";
import {
  DEFAULT_WORKSPACE_ORIGINS,
  formatSmartLinkLabel,
  REPORT_TAGS,
  type ExternalHref,
  type RichBlock,
  type RichInline,
  type ReportTag,
} from "./rich-text-links";
import {
  collectBlockParts,
  flattenInlines,
  stripDisallowedPreviewChars,
  toPlainMessagePreview,
  truncateCodePoints,
  type PreviewMentionLike,
} from "./rich-text-preview";

export interface AgentReportFact {
  readonly label: string;
  readonly blocks: readonly RichBlock[];
}

export interface AgentReportPullRequest {
  readonly href: ExternalHref;
  readonly label: string;
}

export interface AgentReportContent {
  readonly tag: ReportTag | null;
  readonly stepName: string | null;
  readonly title: string;
  readonly titleLine: readonly RichInline[];
  readonly lead: readonly RichBlock[];
  readonly facts: readonly AgentReportFact[];
  readonly nextAction: AgentReportFact | null;
  readonly pullRequest: AgentReportPullRequest | null;
}

export interface AgentReportSummary {
  readonly tag: ReportTag | null;
  readonly stepName: string | null;
  readonly title: string;
  readonly nextAction: string | null;
  readonly pullRequest: AgentReportPullRequest | null;
}

export const REPORT_GAP_MS = 6 * 60 * 60 * 1000;
export const MAX_STEP_NAME_CODE_POINTS = 20;
export const STEP_NAME_RULE = `For a step without a tag of its own, write [STEP], a name of ${MAX_STEP_NAME_CODE_POINTS} characters at most and a colon, such as "[STEP] Offers: two came in".`;
export const MAX_REPORT_TITLE_CODE_POINTS = 160;
export const MAX_REPORT_NEXT_ACTION_CODE_POINTS = 280;

const LABEL_PATTERN =
  /^\s*(\p{Lu}[\p{L}\p{N}'’/&-]*(?: [\p{L}\p{N}'’/&-]+){0,4}):(?=\s|$)/u;
const MAX_LABEL_LENGTH = 40;
const NEXT_ACTION_LABELS: ReadonlySet<string> = new Set([
  "next",
  "next action",
  "next actions",
  "next step",
  "next steps",
]);

const PULL_REQUEST_LABELS: ReadonlySet<string> = new Set([
  "pr",
  "pull request",
  "mr",
  "merge request",
]);

type ReportPart =
  | {
      readonly kind: "line";
      readonly inlines: readonly RichInline[];
      readonly startsBlock: boolean;
    }
  | { readonly kind: "block"; readonly block: RichBlock };

function findInlineTag(inlines: readonly RichInline[]): ReportTag | null {
  for (const node of inlines) {
    if (node.kind === "status") return node.tag;
    if (
      node.kind === "strong" ||
      node.kind === "emphasis" ||
      node.kind === "strikethrough"
    ) {
      const nested = findInlineTag(node.children);
      if (nested !== null) return nested;
    }
  }
  return null;
}

function firstTag(tags: Iterable<ReportTag | null>): ReportTag | null {
  for (const tag of tags) if (tag !== null) return tag;
  return null;
}

function findBlockTag(blocks: readonly RichBlock[]): ReportTag | null {
  for (const block of blocks) {
    switch (block.kind) {
      case "paragraph":
      case "heading": {
        const tag = findInlineTag(block.children);
        if (tag !== null) return tag;
        break;
      }
      case "list": {
        const tag = firstTag(block.items.map(findBlockTag));
        if (tag !== null) return tag;
        break;
      }
      case "table": {
        const tag = firstTag(
          [block.header, ...block.rows].flat().map(findInlineTag),
        );
        if (tag !== null) return tag;
        break;
      }
      case "quote":
      case "code_block":
      case "rule":
        break;
      default: {
        const unhandled: never = block;
        return unhandled;
      }
    }
  }
  return null;
}

export function findReportTag(
  documents: readonly RichTextDocument[],
): ReportTag | null {
  return firstTag(documents.map((document) => findBlockTag(document.blocks)));
}

function splitLines(
  inlines: readonly RichInline[],
): readonly (readonly RichInline[])[] {
  let line: RichInline[] = [];
  const lines = [line];
  for (const node of inlines) {
    if (node.kind !== "text") {
      line.push(node);
      continue;
    }
    for (const [index, text] of node.text.split("\n").entries()) {
      if (index > 0) {
        line = [];
        lines.push(line);
      }
      if (text !== "") line.push({ kind: "text", text });
    }
  }
  return lines.filter((candidate) => flattenInlines(candidate).trim() !== "");
}

function linesOf(inlines: readonly RichInline[]): readonly ReportPart[] {
  return splitLines(inlines).map((line, index) => ({
    kind: "line",
    inlines: line,
    startsBlock: index === 0,
  }));
}

function readLabel(inlines: readonly RichInline[]): string | null {
  let plain = "";
  for (const node of inlines) {
    if (node.kind === "text") plain += node.text;
    else if (node.kind === "strong" || node.kind === "emphasis")
      plain += flattenInlines(node.children);
    else break;
  }
  const label = LABEL_PATTERN.exec(plain)?.[1];
  return label !== undefined && label.length <= MAX_LABEL_LENGTH ? label : null;
}

function dropLeadingCharacters(
  inlines: readonly RichInline[],
  count: number,
): readonly RichInline[] {
  let left = count;
  const kept: RichInline[] = [];
  for (const node of inlines) {
    if (left <= 0) {
      kept.push(node);
    } else if (node.kind === "text") {
      const text = node.text.slice(left);
      left -= node.text.length;
      if (text !== "") kept.push({ kind: "text", text });
    } else if (node.kind === "strong" || node.kind === "emphasis") {
      const length = flattenInlines(node.children).length;
      const children = dropLeadingCharacters(node.children, left);
      left -= length;
      if (children.length > 0) kept.push({ kind: node.kind, children });
    } else {
      kept.push(node);
    }
  }
  return kept;
}

function trimStart(inlines: readonly RichInline[]): readonly RichInline[] {
  const [first, ...rest] = inlines;
  if (first?.kind !== "text") return inlines;
  const text = first.text.trimStart();
  return text === "" ? trimStart(rest) : [{ kind: "text", text }, ...rest];
}

function dropLabel(
  inlines: readonly RichInline[],
  label: string,
): readonly RichInline[] {
  const leadingSpace = /^\s*/.exec(flattenInlines(inlines))?.[0].length ?? 0;
  return trimStart(
    dropLeadingCharacters(inlines, leadingSpace + label.length + 1),
  );
}

function isLabelledItem(item: readonly RichBlock[]): boolean {
  const first = item[0];
  if (first?.kind !== "paragraph") return false;
  const line = splitLines(first.children)[0];
  return line !== undefined && readLabel(line) !== null;
}

function endsWithEmptyLabel(block: RichBlock | undefined): boolean {
  if (block?.kind !== "paragraph" && block?.kind !== "heading") return false;
  const line = splitLines(block.children).at(-1);
  if (line === undefined) return false;
  const label = readLabel(line);
  return label !== null && dropLabel(line, label).length === 0;
}

function hasLabelledLines(
  list: Extract<RichBlock, { readonly kind: "list" }>,
  previous: RichBlock | undefined,
): boolean {
  if (endsWithEmptyLabel(previous)) return list.items.every(isLabelledItem);
  return list.items.some(isLabelledItem) || findBlockTag([list]) !== null;
}

function toParts(blocks: readonly RichBlock[]): readonly ReportPart[] {
  return blocks.flatMap((block, index): readonly ReportPart[] => {
    if (block.kind === "paragraph" || block.kind === "heading")
      return linesOf(block.children);
    if (block.kind === "list" && hasLabelledLines(block, blocks[index - 1]))
      return block.items.flatMap(toParts);
    return [{ kind: "block", block }];
  });
}

function withoutTag(inlines: readonly RichInline[]): readonly RichInline[] {
  return inlines.flatMap((node): readonly RichInline[] => {
    if (node.kind === "status") return [];
    if (
      node.kind === "strong" ||
      node.kind === "emphasis" ||
      node.kind === "strikethrough"
    ) {
      const children = withoutTag(node.children);
      return children.length === 0 ? [] : [{ kind: node.kind, children }];
    }
    return [node];
  });
}

function toTitle(inlines: readonly RichInline[]): string {
  return stripDisallowedPreviewChars(flattenInlines(inlines))
    .replace(/\s+/g, " ")
    .replace(/^[\s:–—-]+/, "")
    .trim();
}

const HIDDEN_CHARACTERS = /[\p{Default_Ignorable_Code_Point}\u2800\s]/gu;

function readStepName(tag: ReportTag | null, title: string): string | null {
  if (tag !== "STEP") return null;
  const name = title.split(/:(?=\s|$)|：/u)[0]?.trim() ?? "";
  return name.replace(HIDDEN_CHARACTERS, "") !== "" &&
    Array.from(name).length <= MAX_STEP_NAME_CODE_POINTS
    ? name
    : null;
}

function findPullRequestInInlines(
  inlines: readonly RichInline[],
): AgentReportPullRequest | null {
  for (const node of inlines) {
    if (node.kind === "external_link") {
      const { kind, label } = formatSmartLinkLabel(node.href);
      if (kind === "github_pr" || kind === "gitlab_mr")
        return { href: node.href, label };
    } else if (
      node.kind === "strong" ||
      node.kind === "emphasis" ||
      node.kind === "strikethrough"
    ) {
      const nested = findPullRequestInInlines(node.children);
      if (nested !== null) return nested;
    }
  }
  return null;
}

function findPullRequest(
  parts: readonly ReportPart[],
): AgentReportPullRequest | null {
  for (const part of parts) {
    if (part.kind === "line") {
      const found = findPullRequestInInlines(part.inlines);
      if (found !== null) return found;
    } else if (part.block.kind === "list") {
      const found = findPullRequest(part.block.items.flatMap(toParts));
      if (found !== null) return found;
    }
  }
  return null;
}

export function readAgentReport(
  documents: readonly RichTextDocument[],
): AgentReportContent {
  const parts = documents.flatMap((document) => toParts(document.blocks));
  const tag = findReportTag(documents);
  const lead: RichBlock[] = [];
  const facts: { label: string; blocks: RichBlock[] }[] = [];
  let current: (typeof facts)[number] | undefined;
  let title = "";
  let titleLine: readonly RichInline[] = [];
  let titleOpen = true;
  let openParagraph: RichInline[] | null = null;

  for (const part of parts) {
    const mayBeTitle = titleOpen;
    if (part.kind === "block") {
      titleOpen = false;
      openParagraph = null;
      (current?.blocks ?? lead).push(part.block);
      continue;
    }
    const line = withoutTag(part.inlines);
    const label = readLabel(line);
    if (
      mayBeTitle &&
      (label === null || findInlineTag(part.inlines) !== null)
    ) {
      title = toTitle(line);
      titleLine = trimStart(line);
      titleOpen = title === "";
      continue;
    }
    titleOpen = false;
    if (label !== null) {
      const value = dropLabel(line, label);
      openParagraph = value.length === 0 ? null : [...value];
      current = {
        label,
        blocks:
          openParagraph === null
            ? []
            : [{ kind: "paragraph", children: openParagraph }],
      };
      facts.push(current);
      continue;
    }
    const continuesFact =
      current !== undefined &&
      (!part.startsBlock || current.blocks.length === 0);
    if (!continuesFact) current = undefined;
    if (openParagraph === null || part.startsBlock) {
      openParagraph = [...line];
      (current?.blocks ?? lead).push({
        kind: "paragraph",
        children: openParagraph,
      });
    } else {
      openParagraph.push({ kind: "text", text: "\n" }, ...line);
    }
  }

  const nextAction =
    facts.find(({ label }) => NEXT_ACTION_LABELS.has(label.toLowerCase())) ??
    null;
  return {
    tag,
    stepName: readStepName(tag, title),
    title,
    titleLine,
    lead,
    facts: facts.filter((fact) => fact !== nextAction),
    nextAction,
    pullRequest:
      findPullRequest(
        facts
          .filter(({ label }) => PULL_REQUEST_LABELS.has(label.toLowerCase()))
          .flatMap(({ blocks }) => toParts(blocks)),
      ) ?? findPullRequest(parts),
  };
}

function flattenFact(fact: AgentReportFact): string {
  const parts: string[] = [];
  collectBlockParts(fact.blocks, parts);
  return stripDisallowedPreviewChars(parts.join(" "))
    .replace(/\s+/g, " ")
    .trim();
}

export const REPORT_START_CHARACTERS = 300;
export const REPORT_START_PATTERN = `^ {0,3}(?:#{1,6} +|[-*+] +|[0-9]{1,9}[.)] +)?([*_~]{0,3})\\[(${REPORT_TAGS.join("|")})\\]`;
const REPORT_START = new RegExp(
  `${REPORT_START_PATTERN}(?=[*_~]*(?:[ \\t\\n]|$))([^\\n]*)`,
);

const PLAIN_LINE = /^[\p{L}\p{N} .,;:!?()'"%/+=#&$€£-]*$/u;

function toPlainLine(line: string): string {
  if (PLAIN_LINE.test(line))
    return line
      .replace(/ +/g, " ")
      .replace(/^[ :-]+/, "")
      .trimEnd();
  return toTitle([
    {
      kind: "text",
      text: line
        .replace(/\[([^\]]*)\]\([^)\s]*\)/g, "$1")
        .replace(/[*~`]+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, ""),
    },
  ]);
}

function closesOnLine(mark: string, line: string): boolean {
  if (mark === "") return true;
  const end = line.indexOf(mark);
  return (
    end !== -1 &&
    !/\s$|[*_~`\\]/.test(line.slice(0, end)) &&
    /^(?:[\s.,:;!?)]|$)/.test(line.slice(end + mark.length))
  );
}

export function readReportTag(
  text: string,
): Pick<AgentReportSummary, "tag" | "stepName"> {
  const start = REPORT_START.exec(text);
  const [whole = "", mark = "", leading, line = ""] = start ?? [];
  const tag = REPORT_TAGS.find((known) => known === leading) ?? null;
  if (tag === null || !closesOnLine(mark, line))
    return { tag: null, stepName: null };
  if (tag !== "STEP") return { tag, stepName: null };
  const ownTitle = toPlainLine(line);
  const title =
    ownTitle === ""
      ? (text
          .slice(whole.length)
          .split("\n")
          .map(toPlainLine)
          .find((candidate) => candidate !== "") ?? "")
      : ownTitle;
  const isLabel = ownTitle === "" && LABEL_PATTERN.test(title);
  return {
    tag,
    stepName:
      isLabel || title.includes("nech:p:") ? null : readStepName(tag, title),
  };
}

export function summarizeAgentReport(input: {
  readonly blocks: readonly unknown[];
  readonly mentions?: readonly PreviewMentionLike[] | undefined;
}): AgentReportSummary {
  const plainMentionLabels = new Map(
    (input.mentions ?? []).map((mention) => [
      mention.participantId.toLowerCase(),
      `@${mention.handle ?? mention.displayName}`,
    ]),
  );
  const report = readAgentReport(
    parseRichMessageBlocks(
      input.blocks.flatMap((block) =>
        typeof block === "object" &&
        block !== null &&
        "type" in block &&
        block.type === "text" &&
        "text" in block &&
        typeof block.text === "string"
          ? [
              {
                text: block.text,
                policy: {
                  allowInternalWorkspaceLinks: false,
                  workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
                  plainMentionLabels,
                },
              } as const,
            ]
          : [],
      ),
    ),
  );
  const nextAction =
    report.nextAction === null ? "" : flattenFact(report.nextAction);
  const title =
    report.title === ""
      ? toPlainMessagePreview({
          ...input,
          maxCodePoints: MAX_REPORT_TITLE_CODE_POINTS,
        })
          .replace(`[${report.tag}]`, "")
          .trim() || "Task without a title"
      : truncateCodePoints(report.title, MAX_REPORT_TITLE_CODE_POINTS);
  return {
    tag: report.tag,
    stepName: report.stepName,
    title,
    nextAction:
      nextAction === ""
        ? null
        : truncateCodePoints(nextAction, MAX_REPORT_NEXT_ACTION_CODE_POINTS),
    pullRequest: report.pullRequest,
  };
}
