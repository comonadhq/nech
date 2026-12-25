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

export function isMarkClosed({ mark, line }: ReportStart): boolean {
  if (mark === "") return true;
  const covered = coverCodeAndNames(line);
  const end = covered.indexOf(mark);
  return (
    end !== -1 &&
    !/\s$|[*_~`\\]|\/\/|www\./iu.test(covered.slice(0, end)) &&
    /^(?:[\s.,:;!?]|$)/.test(covered.slice(end + mark.length))
  );
}
