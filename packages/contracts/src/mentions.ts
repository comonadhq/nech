export const RESERVED_MENTION_HANDLES: readonly string[] = [
  "all",
  "channel",
  "everyone",
  "here",
  "nech",
  "system",
];
export const MAX_INLINE_MENTION_SCAN_TOKENS = 200;
export const INLINE_MENTION_TEXT_BUDGET_CODE_POINTS = 65_536;
export const PG_SPACE_CODE_POINTS: readonly number[] = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0,
  0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007,
  0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
];

export type InlineMentionToken =
  | { readonly kind: "handle"; readonly handle: string }
  | { readonly kind: "id"; readonly participantId: string };

export interface InlineMentionSpan {
  readonly blockIndex: number;
  readonly start: number;
  readonly end: number;
  readonly token: InlineMentionToken;
}

export interface InlineMentionScan {
  readonly spans: readonly InlineMentionSpan[];
}

interface SourceLine {
  readonly text: string;
  readonly start: number;
}

interface Fence {
  readonly marker: string;
  readonly depth: number;
  readonly indent: number;
}

function columns(whitespace: string, cap: number, start = 0): number {
  if (whitespace.length >= cap) return cap;
  let width = 0;
  for (const ch of whitespace) {
    width += ch === "\t" ? 4 - ((start + width) % 4) : 1;
    if (width >= cap) break;
  }
  return width;
}

function unwrapQuotes(line: string, maxDepth = Infinity) {
  let depth = 0;
  let offset = 0;
  const marker = / {0,3}>[ \t]?/y;
  while (depth < maxDepth && marker.test(line)) {
    offset = marker.lastIndex;
    depth++;
  }
  const rest =
    (offset > 0 && line[offset - 1] === "\t" ? "  " : "") + line.slice(offset);
  return { depth, rest };
}

function indentedLine(rest: string, container: number) {
  const whitespace = /^[ \t]*/.exec(rest)?.[0] ?? "";
  return {
    indent: columns(whitespace, container + 4),
    text: rest.slice(whitespace.length),
  };
}

function paragraphs(raw: string): readonly (readonly SourceLine[])[] {
  const result: SourceLine[][] = [];
  let paragraph: SourceLine[] = [];
  const flush = () => {
    if (paragraph.length > 0) result.push(paragraph);
    paragraph = [];
  };
  const lists: number[] = [];
  let previousDepth = 0;
  let fence: Fence | null = null;
  let canIndent = true;

  for (const match of raw.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
    const line = match[1] ?? "";
    const lineEnd = match.index + line.length;
    if (fence !== null) {
      const quoted = unwrapQuotes(line, fence.depth);
      if (quoted.depth < fence.depth) {
        lists.length = 0;
        previousDepth = quoted.depth;
      } else {
        const { indent, text } = indentedLine(quoted.rest, fence.indent);
        if (!text || indent >= fence.indent) {
          if (
            indent - fence.indent <= 3 &&
            text.startsWith(fence.marker) &&
            /^(?:`{3,}|~{3,})[ \t]*$/.test(text)
          ) {
            fence = null;
            canIndent = true;
          }
          continue;
        }
      }
      fence = null;
      canIndent = true;
    }

    const { depth, rest } = unwrapQuotes(line);
    let { indent, text } = indentedLine(rest, lists.at(-1) ?? 0);
    if (!text || depth !== previousDepth) {
      flush();
      if (text || depth < previousDepth) lists.length = 0;
      previousDepth = depth;
      canIndent = true;
      if (!text) continue;
    }
    while (indent < (lists.at(-1) ?? 0)) lists.pop();

    for (let unwrap = 0; text; unwrap++) {
      const container = lists.at(-1) ?? 0;
      if (indent - container >= 4 && canIndent) {
        flush();
        break;
      }
      if (indent - container <= 3) {
        const opener = /^(?:(`{3,})[^`]*|(~{3,}).*)$/s.exec(text);
        const marker = opener?.[1] ?? opener?.[2];
        if (marker) {
          flush();
          fence = { marker, depth: previousDepth, indent: container };
          break;
        }
        if (
          /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text) ||
          (paragraph.length > 0 && /^=+[ \t]*$/.test(text))
        ) {
          flush();
          canIndent = true;
          break;
        }
        if (/^#{1,6}(?:[ \t]|$)/.test(text)) {
          flush();
          result.push([{ text, start: lineEnd - text.length }]);
          canIndent = true;
          break;
        }
        if (unwrap < 8 && text.startsWith(">")) {
          flush();
          const inner = unwrapQuotes(text);
          previousDepth += inner.depth;
          lists.length = 0;
          canIndent = true;
          ({ indent, text } = indentedLine(inner.rest, 0));
          continue;
        }
        const list =
          unwrap < 8 ? /^([-+*]|[0-9]{1,9}[.)])([ \t]+|$)/.exec(text) : null;
        if (list) {
          flush();
          canIndent = true;
          const markerEnd = indent + (list[1]?.length ?? 0);
          text = text.slice(list[0].length);
          const gap = columns(list[2] ?? "", 5, markerEnd);
          lists.push(markerEnd + (!text || gap >= 5 ? 1 : gap));
          indent = markerEnd + gap;
          continue;
        }
      }
      canIndent = false;
      paragraph.push({ text, start: lineEnd - text.length });
      break;
    }
  }
  flush();
  return result;
}

function maskCode(text: string): string {
  const runs = Array.from(text.matchAll(/`+/g));
  const nextEnd = new Map<number, number>();
  const pairs = new Map<number, number>();
  for (const run of runs.reverse()) {
    let start = run.index;
    while (start > 0 && text[start - 1] === "\\") start--;
    const length = run[0].length;
    const close = nextEnd.get(length - ((run.index - start) % 2));
    if (close !== undefined) pairs.set(run.index, close);
    nextEnd.set(length, run.index + length);
  }
  let cursor = 0;
  const parts: string[] = [];
  for (const run of runs.reverse()) {
    if (run.index < cursor) continue;
    const end = pairs.get(run.index);
    if (end === undefined) continue;
    parts.push(text.slice(cursor, run.index), " ".repeat(end - run.index));
    cursor = end;
  }
  return parts.join("") + text.slice(cursor);
}

const pgSpace = PG_SPACE_CODE_POINTS.map(
  (cp) => `\\u${cp.toString(16).padStart(4, "0")}`,
).join("");
const urlTail = `[^${pgSpace}<>]+`;
const email =
  /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*/;
const autolink = new RegExp(
  `<(?:(?:https?://|mailto:)${urlTail}|${email.source})>`,
  "gi",
);
const url = new RegExp(`https?://${urlTail}`, "gi");
const mention =
  /(?<=^|[^A-Za-z0-9._%+@-])@(?:\[nech:p:([0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12})\]|([A-Za-z0-9][A-Za-z0-9_-]{0,30}[A-Za-z0-9]))(?![A-Za-z0-9_-]|\.[A-Za-z0-9])/g;

function mask(match: string): string {
  return " ".repeat(match.length);
}

function scanParagraph(
  lines: readonly SourceLine[],
  blockIndex: number,
): InlineMentionSpan[] {
  const paragraph = lines.map((line) => line.text).join("\n");
  if (!paragraph.includes("@")) return [];
  const clean = maskCode(paragraph)
    .replace(autolink, mask)
    .replace(/(?<=\])\((?:[^()\n]|\([^()\n]*\))*\)/g, mask)
    .replace(url, mask)
    .replace(/\\[\\@[\]`]/g, mask);
  const spans: InlineMentionSpan[] = [];
  let lineIndex = 0;
  let lineStart = 0;
  for (const match of clean.matchAll(mention)) {
    const handle = match[2]?.toLowerCase();
    const participantId = match[1]?.toLowerCase();
    let token: InlineMentionToken;
    if (participantId !== undefined) token = { kind: "id", participantId };
    else if (handle !== undefined && !RESERVED_MENTION_HANDLES.includes(handle))
      token = { kind: "handle", handle };
    else continue;
    let line = lines[lineIndex];
    while (line && match.index >= lineStart + line.text.length) {
      lineStart += line.text.length + 1;
      line = lines[++lineIndex];
    }
    if (line === undefined) throw new Error("Mention outside paragraph");
    const start = line.start + match.index - lineStart;
    spans.push({ blockIndex, start, end: start + match[0].length, token });
  }
  return spans;
}

export function scanInlineMentions(
  blocks: readonly unknown[],
): InlineMentionScan {
  const spans: InlineMentionSpan[] = [];
  let remaining = INLINE_MENTION_TEXT_BUDGET_CODE_POINTS;
  for (const [blockIndex, block] of blocks.entries()) {
    if (remaining === 0) break;
    if (
      typeof block !== "object" ||
      block === null ||
      Array.isArray(block) ||
      !("type" in block) ||
      block.type !== "text" ||
      !("text" in block) ||
      typeof block.text !== "string"
    )
      continue;
    let end = 0;
    for (const char of block.text) {
      end += char.length;
      if (--remaining === 0) break;
    }
    const raw = block.text.slice(0, end);
    if (!raw.includes("@")) continue;
    for (const paragraph of paragraphs(raw))
      spans.push(...scanParagraph(paragraph, blockIndex));
  }
  return { spans };
}

export function inlineMentionTokens(
  scan: InlineMentionScan,
  limit: number,
): readonly InlineMentionToken[] {
  const max = Math.min(Math.trunc(limit), MAX_INLINE_MENTION_SCAN_TOKENS);
  const tokens: InlineMentionToken[] = [];
  const seen = new Set<string>();
  for (const { token } of scan.spans) {
    if (tokens.length >= max) break;
    const key =
      token.kind === "id" ? "p:" + token.participantId : "h:" + token.handle;
    if (!seen.has(key)) {
      seen.add(key);
      tokens.push(token);
    }
  }
  return tokens;
}
