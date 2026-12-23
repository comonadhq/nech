import {
  parseInlineLines,
  sanitizePlainMentionIds,
  shouldHideRawMentionIds,
  type ParseBudgetState,
  type SourceLine,
} from "./rich-text-inline";
import {
  RICH_TEXT_LIMITS,
  type RichAlign,
  type RichBlock,
  type RichCell,
} from "./rich-text-links";

export interface BlockLine extends SourceLine {
  readonly col: number;
  readonly lazy?: boolean;
}

function indentOf(
  text: string,
  startColumn = 0,
): {
  readonly width: number;
  readonly length: number;
} {
  let width = 0;
  let length = 0;
  for (; length < text.length; length += 1) {
    if (text[length] === " ") width += 1;
    else if (text[length] === "\t") width += 4 - ((startColumn + width) % 4);
    else break;
  }
  return { width, length };
}

function dedent(line: BlockLine, columns: number): BlockLine {
  let width = 0;
  let length = 0;
  while (
    width < columns &&
    (line.text[length] === " " || line.text[length] === "\t")
  ) {
    width += line.text[length] === "\t" ? 4 - ((line.col + width) % 4) : 1;
    length += 1;
  }
  const remainder = width > columns ? " ".repeat(width - columns) : "";
  return {
    text: remainder + line.text.slice(length),
    start: line.start + length - remainder.length,
    col: line.col + Math.min(width, columns),
    ...(line.lazy === true ? { lazy: true } : {}),
  };
}

function stripQuotePrefix(line: BlockLine): BlockLine | null {
  if (line.lazy) return null;
  const indent = indentOf(line.text, line.col);
  if (indent.width > 3 || line.text[indent.length] !== ">") return null;
  const afterPos = indent.length + 1;
  const afterCol = line.col + indent.width + 1;
  const rest: BlockLine = {
    text: line.text.slice(afterPos),
    start: line.start + afterPos,
    col: afterCol,
  };
  const next = rest.text[0];
  if (next === " " || next === "\t") {
    return dedent(rest, 1);
  }
  return rest;
}

const LIST_PATTERN = /^([-+*]|[0-9]{1,9}[.)])(?:[ \t]+|$)/;
const RULE_PATTERN = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ATX_HEADING_PATTERN = /^(#{1,6})(?:[ \t]+([\s\S]*)|[ \t]*)$/;

function isAsciiBlank(text: string): boolean {
  return /^[ \t]*$/.test(text);
}

function trimAsciiEnd(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) {
    end -= 1;
  }
  return text.slice(0, end);
}

function trimAscii(text: string): string {
  const trimmed = trimAsciiEnd(text);
  let start = 0;
  while (
    start < trimmed.length &&
    (trimmed[start] === " " || trimmed[start] === "\t")
  ) {
    start += 1;
  }
  return trimmed.slice(start);
}

function stripClosingHashes(content: string): string {
  const end = trimAsciiEnd(content).length;
  let hashStart = end;
  while (hashStart > 0 && content[hashStart - 1] === "#") {
    hashStart -= 1;
  }
  if (
    hashStart < end &&
    (hashStart === 0 ||
      content[hashStart - 1] === " " ||
      content[hashStart - 1] === "\t")
  ) {
    return trimAsciiEnd(content.slice(0, hashStart));
  }
  return content;
}

interface MatchedListMarker {
  readonly marker: string;
  readonly family: string;
  readonly contentColumn: number;
  readonly firstInner: BlockLine;
}

function matchListMarker(
  line: BlockLine,
  interruptingParagraph: boolean,
  expectedFamily?: string,
): MatchedListMarker | null {
  const lead = indentOf(line.text, line.col);
  if (lead.width > 3) return null;
  const rest = line.text.slice(lead.length);
  if (RULE_PATTERN.test(rest)) return null;
  const marker = LIST_PATTERN.exec(rest)?.[1];
  if (marker === undefined) return null;
  const family = marker.at(-1) ?? "";
  if (expectedFamily !== undefined && family !== expectedFamily) return null;
  if (
    interruptingParagraph &&
    (isAsciiBlank(rest.slice(marker.length)) ||
      (/^[0-9]/.test(marker) && Number.parseInt(marker, 10) !== 1))
  ) {
    return null;
  }
  const markerEndColumn = line.col + lead.width + marker.length;
  const afterMarker: BlockLine = {
    text: rest.slice(marker.length),
    start: line.start + lead.length + marker.length,
    col: markerEndColumn,
  };
  const gap = indentOf(afterMarker.text, markerEndColumn);
  const pad =
    gap.width >= 1 && gap.width <= 4 && afterMarker.text.length > gap.length
      ? gap.width
      : 1;
  return {
    marker,
    family,
    contentColumn: lead.width + marker.length + pad,
    firstInner: dedent(afterMarker, pad),
  };
}

function readFence(
  body: string,
): { readonly mark: string; readonly info: string } | null {
  const found = /^(`{3,}|~{3,})([\s\S]*)$/.exec(body);
  const mark = found?.[1];
  const info = found?.[2] ?? "";
  if (mark === undefined || (mark.startsWith("`") && info.includes("`"))) {
    return null;
  }
  return { mark, info };
}

function splitRow(line: SourceLine): SourceLine[] {
  const cells: SourceLine[] = [];
  let from = 0;
  const push = (to: number): void => {
    const raw = line.text.slice(from, to);
    const lead = raw.length - raw.trimStart().length;
    cells.push({ text: raw.trim(), start: line.start + from + lead });
  };
  for (let i = 0; i < line.text.length; i += 1) {
    if (line.text[i] === "\\") i += 1;
    else if (line.text[i] === "|") {
      push(i);
      from = i + 1;
    }
  }
  push(line.text.length);
  if (cells[0]?.text === "") cells.shift();
  if (cells.at(-1)?.text === "") cells.pop();
  return cells;
}

function parseTableAlign(
  line: SourceLine | undefined,
  columns: number,
): RichAlign[] | null {
  if (
    line === undefined ||
    !/^[ \t|:-]+$/.test(line.text) ||
    !line.text.includes("-")
  ) {
    return null;
  }
  const cells = splitRow(line);
  if (
    cells.length !== columns ||
    columns === 0 ||
    columns > RICH_TEXT_LIMITS.tableColumns
  ) {
    return null;
  }
  const align: RichAlign[] = [];
  for (const { text } of cells) {
    if (!/^:?-+:?$/.test(text)) return null;
    align.push(
      text.startsWith(":")
        ? text.endsWith(":")
          ? "center"
          : "left"
        : text.endsWith(":")
          ? "right"
          : null,
    );
  }
  return align;
}

function startsNonTableBlock(line: BlockLine): boolean {
  if (line.lazy) return false;
  if (isAsciiBlank(line.text)) return true;
  const indent = indentOf(line.text, line.col);
  if (indent.width > 3) return false;
  const body = line.text.slice(indent.length);
  return (
    readFence(body) !== null ||
    RULE_PATTERN.test(body) ||
    ATX_HEADING_PATTERN.test(body) ||
    body.startsWith(">") ||
    matchListMarker(line, false) !== null
  );
}

function hasUnescapedPipe(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "|") return true;
  }
  return false;
}

function tableAt(
  lines: readonly BlockLine[],
  i: number,
): { readonly header: SourceLine[]; readonly align: RichAlign[] } | null {
  const line = lines[i];
  const below = lines[i + 1];
  if (
    line === undefined ||
    below === undefined ||
    line.lazy === true ||
    below.lazy === true ||
    !hasUnescapedPipe(line.text) ||
    !below.text.includes("|") ||
    !/^[ \t|:-]+$/.test(below.text)
  ) {
    return null;
  }
  const header = splitRow(line);
  const align = parseTableAlign(below, header.length);
  return align === null ? null : { header, align };
}

function mergeOverflowCells(
  line: SourceLine,
  rowCells: readonly SourceLine[],
  columnCount: number,
): SourceLine[] {
  if (rowCells.length <= columnCount) {
    return [...rowCells];
  }
  const merged = rowCells.slice(0, columnCount - 1);
  const firstOverflow = rowCells[columnCount - 1];
  const lastOverflow = rowCells.at(-1);
  if (firstOverflow !== undefined && lastOverflow !== undefined) {
    const startOffset = firstOverflow.start - line.start;
    const endOffset =
      lastOverflow.start - line.start + lastOverflow.text.length;
    merged.push({
      text: line.text.slice(startOffset, endOffset),
      start: firstOverflow.start,
    });
  }
  return merged;
}

function isClosingFence(line: BlockLine, fenceMark: string): boolean {
  const indent = indentOf(line.text, line.col);
  if (indent.width > 3 || line.text[indent.length] !== fenceMark[0]) {
    return false;
  }
  const trimmed = trimAsciiEnd(line.text.slice(indent.length));
  return (
    trimmed.startsWith(fenceMark) &&
    trimmed.replaceAll(fenceMark[0] ?? "", "") === ""
  );
}

type ContainerFrame =
  | { readonly kind: "quote" }
  | { readonly kind: "list"; readonly minIndent: number };

interface InnerParagraphState {
  frames: ContainerFrame[];
  fenceMark: string | null;
  inTable: boolean;
  inParagraph: boolean;
  previousLine: BlockLine | null;
}

function createInnerParagraphState(): InnerParagraphState {
  return {
    frames: [],
    fenceMark: null,
    inTable: false,
    inParagraph: false,
    previousLine: null,
  };
}

function advanceInnerParagraphState(
  tracker: InnerParagraphState,
  line: BlockLine,
  remainingDepth: number,
): void {
  let effective = line;
  let matched = 0;
  for (; matched < tracker.frames.length; matched += 1) {
    const frame = tracker.frames[matched];
    if (frame === undefined) break;
    if (frame.kind === "quote") {
      const stripped = stripQuotePrefix(effective);
      if (stripped === null) break;
      effective = stripped;
      continue;
    }
    if (isAsciiBlank(effective.text)) {
      continue;
    }
    if (indentOf(effective.text, effective.col).width < frame.minIndent) {
      break;
    }
    effective = dedent(effective, frame.minIndent);
  }

  if (tracker.fenceMark !== null) {
    if (matched === tracker.frames.length) {
      if (isClosingFence(effective, tracker.fenceMark)) {
        tracker.fenceMark = null;
      }
      tracker.inParagraph = false;
      tracker.inTable = false;
      tracker.previousLine = null;
      return;
    }
    tracker.fenceMark = null;
    tracker.frames.length = matched;
    tracker.inParagraph = false;
    tracker.inTable = false;
    tracker.previousLine = null;
  } else if (matched < tracker.frames.length) {
    if (isAsciiBlank(effective.text)) {
      tracker.frames.length = matched;
      tracker.inParagraph = false;
      tracker.inTable = false;
      tracker.previousLine = null;
      return;
    }
    if (tracker.inParagraph && !startsNonTableBlock(effective)) {
      tracker.previousLine = { ...effective, lazy: true };
      return;
    }
    tracker.frames.length = matched;
    tracker.inParagraph = false;
    tracker.inTable = false;
    tracker.previousLine = null;
  }

  let indent = indentOf(effective.text, effective.col);
  let body = effective.text.slice(indent.length);
  if (body === "") {
    tracker.inParagraph = false;
    tracker.inTable = false;
    tracker.previousLine = null;
    return;
  }

  if (effective.lazy) {
    tracker.inParagraph = true;
    tracker.previousLine = effective;
    return;
  }

  while (tracker.frames.length < remainingDepth && indent.width <= 3) {
    const strippedQuote = stripQuotePrefix(effective);
    if (strippedQuote !== null) {
      tracker.frames.push({ kind: "quote" });
      effective = strippedQuote;
      indent = indentOf(effective.text, effective.col);
      body = effective.text.slice(indent.length);
      tracker.inTable = false;
      tracker.inParagraph = false;
      tracker.previousLine = null;
      if (body === "") return;
      continue;
    }
    const matchedList = matchListMarker(effective, tracker.inParagraph);
    if (matchedList !== null) {
      tracker.frames.push({
        kind: "list",
        minIndent: matchedList.contentColumn,
      });
      effective = matchedList.firstInner;
      indent = indentOf(effective.text, effective.col);
      body = effective.text.slice(indent.length);
      tracker.inTable = false;
      tracker.inParagraph = false;
      tracker.previousLine = null;
      if (body === "") return;
      continue;
    }
    break;
  }

  if (indent.width <= 3) {
    const fence = readFence(body);
    if (fence !== null) {
      tracker.fenceMark = fence.mark;
      tracker.inParagraph = false;
      tracker.inTable = false;
      tracker.previousLine = null;
      return;
    }
    if (
      !effective.lazy &&
      tracker.inParagraph &&
      /^(?:=+|-+)[ \t]*$/.test(body)
    ) {
      tracker.inParagraph = false;
      tracker.inTable = false;
      tracker.previousLine = null;
      return;
    }
    if (RULE_PATTERN.test(body) || ATX_HEADING_PATTERN.test(body)) {
      tracker.inParagraph = false;
      tracker.inTable = false;
      tracker.previousLine = null;
      return;
    }
  }

  if (tracker.inTable) {
    tracker.inParagraph = false;
    tracker.previousLine = null;
    return;
  }
  if (
    tracker.previousLine !== null &&
    tableAt([tracker.previousLine, effective], 0) !== null
  ) {
    tracker.inTable = true;
    tracker.inParagraph = false;
    tracker.previousLine = null;
    return;
  }

  tracker.inParagraph = true;
  tracker.previousLine = effective;
}

export function splitSourceLines(text: string): BlockLine[] {
  const lines: BlockLine[] = [];
  let start = 0;
  for (const match of text.matchAll(/\r\n?|\n/g)) {
    lines.push({ text: text.slice(start, match.index), start, col: 0 });
    start = match.index + match[0].length;
  }
  lines.push({ text: text.slice(start), start, col: 0 });
  return lines;
}

export function parseBlocks(
  lines: readonly BlockLine[],
  depth: number,
  state: ParseBudgetState,
): RichBlock[] {
  const out: RichBlock[] = [];
  const add = (block: RichBlock): void => {
    out.push(block);
    state.nodes += 1;
  };
  const nests = depth < RICH_TEXT_LIMITS.blockDepth;
  let paragraph: BlockLine[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      const own = paragraph;
      paragraph = [];
      add({ kind: "paragraph", children: parseInlineLines(own, state) });
    }
  };

  for (let i = 0; i < lines.length;) {
    if (state.nodes > RICH_TEXT_LIMITS.nodes || state.limitExceeded) break;
    const line = lines[i];
    if (line === undefined) break;
    const indent = indentOf(line.text, line.col);
    const body = line.text.slice(indent.length);

    if (body === "") {
      flushParagraph();
      i += 1;
      continue;
    }

    if (!line.lazy && indent.width <= 3) {
      const fence = readFence(body);
      if (fence !== null) {
        flushParagraph();
        state.leading = false;
        const code: string[] = [];
        for (i += 1; i < lines.length; i += 1) {
          const inner = lines[i];
          if (inner === undefined) break;
          if (isClosingFence(inner, fence.mark)) {
            i += 1;
            break;
          }
          code.push(dedent(inner, indent.width).text);
        }
        const hideIds = shouldHideRawMentionIds(state.policy);
        const rawInfo = trimAscii(fence.info);
        const trimmedInfo = hideIds
          ? sanitizePlainMentionIds(rawInfo, state.policy)
          : rawInfo;
        const language =
          /^[A-Za-z0-9+#._-]{1,32}/.exec(trimmedInfo)?.[0] ?? null;
        const info = trimmedInfo === "" ? null : trimmedInfo;
        const rawCode = code.join("\n");
        add({
          kind: "code_block",
          language,
          info,
          text: hideIds
            ? sanitizePlainMentionIds(rawCode, state.policy)
            : rawCode,
        });
        continue;
      }

      if (paragraph.length > 0 && /^(?:=+|-+)[ \t]*$/.test(body)) {
        add({
          kind: "heading",
          level: body.startsWith("=") ? 1 : 2,
          children: parseInlineLines(paragraph.splice(0), state),
        });
        i += 1;
        continue;
      }

      if (RULE_PATTERN.test(body)) {
        flushParagraph();
        state.leading = false;
        add({ kind: "rule" });
        i += 1;
        continue;
      }

      const heading = ATX_HEADING_PATTERN.exec(body);
      if (heading !== null) {
        flushParagraph();
        const content = heading[2] ?? "";
        const cleaned = stripClosingHashes(content);
        add({
          kind: "heading",
          level: heading[1]?.length ?? 1,
          children: parseInlineLines(
            [
              {
                text: cleaned,
                start: line.start + line.text.length - content.length,
              },
            ],
            state,
          ),
        });
        i += 1;
        continue;
      }

      if (body.startsWith(">")) {
        if (!nests) {
          state.limitExceeded = true;
          break;
        }
        flushParagraph();
        const inner: BlockLine[] = [];
        const innerDepth = Math.max(
          0,
          RICH_TEXT_LIMITS.blockDepth - (depth + 1),
        );
        const tracker = createInnerParagraphState();
        for (; i < lines.length; i += 1) {
          const quoted = lines[i];
          if (quoted === undefined) break;
          const stripped = stripQuotePrefix(quoted);
          if (stripped !== null) {
            inner.push(stripped);
            advanceInnerParagraphState(tracker, stripped, innerDepth);
            continue;
          }
          if (tracker.inParagraph && !startsNonTableBlock(quoted)) {
            const lazyLine: BlockLine = { ...quoted, lazy: true };
            inner.push(lazyLine);
            advanceInnerParagraphState(tracker, lazyLine, innerDepth);
            continue;
          }
          break;
        }
        add({ kind: "quote", blocks: parseBlocks(inner, depth + 1, state) });
        continue;
      }

      const initialList = matchListMarker(line, paragraph.length > 0);
      if (initialList !== null) {
        if (!nests) {
          state.limitExceeded = true;
          break;
        }
        flushParagraph();
        const { marker, family } = initialList;
        const items: RichBlock[][] = [];
        const innerDepth = Math.max(
          0,
          RICH_TEXT_LIMITS.blockDepth - (depth + 1),
        );
        while (i < lines.length) {
          if (state.nodes > RICH_TEXT_LIMITS.nodes || state.limitExceeded) {
            break;
          }
          const first = lines[i];
          if (first === undefined) break;
          const matchedItem = matchListMarker(first, false, family);
          if (matchedItem === null) break;
          const column = matchedItem.contentColumn;
          const firstInner = matchedItem.firstInner;
          const inner: BlockLine[] = [firstInner];
          const tracker = createInnerParagraphState();
          advanceInnerParagraphState(tracker, firstInner, innerDepth);
          for (i += 1; i < lines.length; i += 1) {
            const next = lines[i];
            if (next === undefined) break;
            const blank = isAsciiBlank(next.text);
            if (!blank && indentOf(next.text, next.col).width >= column) {
              const dedented = dedent(next, column);
              inner.push(dedented);
              advanceInnerParagraphState(tracker, dedented, innerDepth);
              continue;
            }
            if (blank) {
              if (inner.length === 1 && isAsciiBlank(firstInner.text)) {
                break;
              }
              let probe = i + 1;
              while (
                probe < lines.length &&
                isAsciiBlank(lines[probe]?.text ?? "")
              ) {
                probe += 1;
              }
              const following = lines[probe];
              const continues =
                following !== undefined &&
                indentOf(following.text, following.col).width >= column;
              const openUnquotedFence =
                tracker.fenceMark !== null &&
                !tracker.frames.some((frame) => frame.kind === "quote");
              if (!continues && !openUnquotedFence) {
                break;
              }
              for (; i < probe; i += 1) {
                const blankLine = lines[i];
                if (blankLine === undefined) break;
                const dedentedBlank = dedent(blankLine, column);
                inner.push(dedentedBlank);
                advanceInnerParagraphState(tracker, dedentedBlank, innerDepth);
              }
              if (!continues) {
                break;
              }
              i -= 1;
              continue;
            }
            if (tracker.inParagraph && !startsNonTableBlock(next)) {
              const lazyLine: BlockLine = { ...next, lazy: true };
              inner.push(lazyLine);
              advanceInnerParagraphState(tracker, lazyLine, innerDepth);
              continue;
            }
            break;
          }
          state.nodes += 1;
          items.push(parseBlocks(inner, depth + 1, state));
          state.leading = false;
          let nextNonBlank = i;
          while (
            nextNonBlank < lines.length &&
            isAsciiBlank(lines[nextNonBlank]?.text ?? "")
          ) {
            nextNonBlank += 1;
          }
          const nextItem = lines[nextNonBlank];
          if (
            nextNonBlank > i &&
            nextItem !== undefined &&
            matchListMarker(nextItem, false, family) !== null
          ) {
            i = nextNonBlank;
          }
        }
        add({
          kind: "list",
          start: /^[0-9]/.test(marker) ? Number.parseInt(marker, 10) : null,
          items,
        });
        continue;
      }

      const table = tableAt(lines, i);
      if (table !== null) {
        flushParagraph();
        const header = table.header.map((cell) => {
          state.nodes += 1;
          return parseInlineLines([cell], state, true);
        });
        const rows: RichCell[][] = [];
        for (i += 2; i < lines.length; i += 1) {
          if (state.nodes > RICH_TEXT_LIMITS.nodes || state.limitExceeded) {
            break;
          }
          const row = lines[i];
          if (row === undefined || startsNonTableBlock(row)) break;
          state.nodes += 1;
          const cells = mergeOverflowCells(row, splitRow(row), header.length);
          if (cells.length < header.length) {
            state.nodes += 1;
          }
          rows.push(
            cells.map((cell) => {
              state.nodes += 1;
              return parseInlineLines([cell], state, true);
            }),
          );
        }
        state.leading = false;
        add({ kind: "table", align: table.align, header, rows });
        continue;
      }
    }

    paragraph.push(line);
    i += 1;
  }

  if (!state.limitExceeded) {
    flushParagraph();
  }
  return out;
}
