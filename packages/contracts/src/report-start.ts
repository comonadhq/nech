import { REPORT_TAGS, type ReportTag } from "./rich-text-links";

export interface ReportStart {
  readonly tag: ReportTag;
  readonly mark: string;
  readonly line: string;
  readonly end: number;
}

const REPORT_START = new RegExp(
  `^((?:[ \\t]*\\n)* {0,3}(?:#{1,6} +|[-*+] +|[0-9]{1,9}[.)] +)?([*_~]{0,3})\\[(${REPORT_TAGS.join("|")})\\])(?=[*_~]*(?:[ \\t\\n]|$))([^\\n]*)`,
);

const UNUSUAL_START = new RegExp(
  `^[\\s\\uFEFF|>*_~+#.)0-9-]{0,40}\\[(?:${REPORT_TAGS.join("|")})\\]`,
);

export function mayStartUnusually(text: string): boolean {
  return UNUSUAL_START.test(text);
}

export function findReportStart(text: string): ReportStart | null {
  const [, lead = "", mark = "", leading, line = ""] =
    REPORT_START.exec(text) ?? [];
  const tag = REPORT_TAGS.find((known) => known === leading);
  const hasLoneTilde = mark.replace("~~", "").includes("~");
  return tag === undefined || hasLoneTilde
    ? null
    : { tag, mark, line, end: lead.length };
}

function coverCodeAndNames(line: string): string {
  return line
    .replace(/(?<!`)`[^`]+`(?!`)/g, (code) => ".".repeat(code.length))
    .replace(/(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}])/gu, "x");
}

function dropMark({ mark, line }: ReportStart): string | null {
  if (mark === "") return line;
  const covered = coverCodeAndNames(line);
  const end = covered.indexOf(mark);
  return end !== -1 &&
    !/\s$|[*_~`\\]|\/\/|www\./iu.test(covered.slice(0, end)) &&
    /^(?:[\s.,:;!?]|$)/.test(covered.slice(end + mark.length))
    ? line.slice(0, end) + line.slice(end + mark.length)
    : null;
}

export function isMarkClosed(start: ReportStart): boolean {
  return dropMark(start) !== null;
}

export const STEP_NAME_END = /:(?=\s|$)|：/u;
const PLAIN =
  "(?:(?![*_~`\\\\\\[\\]<>@&|])[\\p{L}\\p{M}\\p{N}\\p{P}\\p{S}]|&(?![#\\p{L}\\p{N}]+;))";
const PLAIN_NAME = new RegExp(
  `^(?:${PLAIN}| |(?<=[\\p{L}\\p{N}])_(?=[\\p{L}\\p{N}])|\`${PLAIN}(?:(?:${PLAIN}| )*${PLAIN})?\`)*$`,
  "u",
);

export function readPlainName(start: ReportStart): string | null {
  const line = dropMark(start);
  if (line === null || /#\s*$/u.test(line)) return null;
  const name = line
    .replace(/^[\s:–—-]+/u, "")
    .split(STEP_NAME_END)[0]
    ?.trim();
  return name !== undefined &&
    name !== "" &&
    PLAIN_NAME.test(name) &&
    !/``|\/\/|www\./iu.test(name)
    ? name.replace(/`/g, "").replace(/ +/g, " ")
    : null;
}
