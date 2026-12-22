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

function indentOf(text: string): {
  readonly width: number;
  readonly length: number;
} {
  let width = 0;
  let length = 0;
  for (; length < text.length; length += 1) {
    if (text[length] === " ") width += 1;
    else if (text[length] === "\t") width += 4 - (width % 4);
    else break;
  }
  return { width, length };
}

function dedent(line: SourceLine, columns: number): SourceLine {
  let width = 0;
  let length = 0;
  while (
    width < columns &&
    (line.text[length] === " " || line.text[length] === "\t")
  ) {
    width += line.text[length] === "\t" ? 4 - (width % 4) : 1;
    length += 1;
  }
  return { text: line.text.slice(length), start: line.start + length };
}

const LIST_PATTERN = /^([-+*]|[0-9]{1,9}[.)])(?:[ \t]+|$)/;
const RULE_PATTERN = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

function readFence(
  body: string,
): { readonly mark: string; readonly info: string } | null {
  const found = /^(`{3,}|~{3,})(.*)$/.exec(body);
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

function startsNonTableBlock(line: SourceLine, nests: boolean): boolean {
  if (line.text.trim() === "") return true;
  const indent = indentOf(line.text);
  if (indent.width > 3) return false;
  const body = line.text.slice(indent.length);
  return (
    readFence(body) !== null ||
    RULE_PATTERN.test(body) ||
    /^(#{1,6})(?:[ \t]+|$)/.test(body) ||
    (nests && body.startsWith(">")) ||
    (nests && LIST_PATTERN.test(body))
  );
}

function tableAt(
  lines: readonly SourceLine[],
  i: number,
): { readonly header: SourceLine[]; readonly align: RichAlign[] } | null {
  const line = lines[i];
  const below = lines[i + 1];
  if (
    line === undefined ||
    below === undefined ||
    !line.text.includes("|") ||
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

export function splitSourceLines(text: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  for (const match of text.matchAll(/\r\n?|\n/g)) {
    lines.push({ text: text.slice(start, match.index), start });
    start = match.index + match[0].length;
  }
  lines.push({ text: text.slice(start), start });
  return lines;
}

export function parseBlocks(
  lines: readonly SourceLine[],
  depth: number,
  state: ParseBudgetState,
): RichBlock[] {
  const out: RichBlock[] = [];
  const add = (block: RichBlock): void => {
    out.push(block);
    state.nodes += 1;
  };
  const nests = depth < RICH_TEXT_LIMITS.blockDepth;
  let paragraph: SourceLine[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      const own = paragraph;
      paragraph = [];
      add({ kind: "paragraph", children: parseInlineLines(own, state) });
    }
  };

  for (let i = 0; i < lines.length;) {
    if (state.nodes > RICH_TEXT_LIMITS.nodes) break;
    const line = lines[i];
    if (line === undefined) break;
    const indent = indentOf(line.text);
    const body = line.text.slice(indent.length);

    if (body === "") {
      flushParagraph();
      i += 1;
      continue;
    }

    if (indent.width <= 3) {
      const fence = readFence(body);
      if (fence !== null) {
        flushParagraph();
        state.leading = false;
        const code: string[] = [];
        for (i += 1; i < lines.length; i += 1) {
          const inner = lines[i];
          if (inner === undefined) break;
          const innerIndent = indentOf(inner.text);
          const trimmed = inner.text.slice(innerIndent.length).trimEnd();
          if (
            innerIndent.width <= 3 &&
            trimmed.startsWith(fence.mark) &&
            trimmed.replaceAll(fence.mark[0] ?? "", "") === ""
          ) {
            i += 1;
            break;
          }
          code.push(dedent(inner, indent.width).text);
        }
        const hideIds = shouldHideRawMentionIds(state.policy);
        const rawInfo = fence.info.trim();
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
        add({ kind: "rule" });
        i += 1;
        continue;
      }

      const heading = /^(#{1,6})[ \t]+(.*)$/.exec(body);
      if (heading !== null) {
        flushParagraph();
        const content = heading[2] ?? "";
        const cleaned = content.replace(/(?:^|[ \t])#+[ \t]*$/, "");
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

      if (nests && body.startsWith(">")) {
        flushParagraph();
        const inner: SourceLine[] = [];
        let lastHadParagraph = false;
        for (; i < lines.length; i += 1) {
          const quoted = lines[i];
          if (quoted === undefined) break;
          const mark = /^ {0,3}> ?/.exec(quoted.text);
          if (mark !== null) {
            const stripped = {
              text: quoted.text.slice(mark[0].length),
              start: quoted.start + mark[0].length,
            };
            inner.push(stripped);
            lastHadParagraph =
              stripped.text.trim() !== "" &&
              !startsNonTableBlock(stripped, true);
            continue;
          }
          if (
            lastHadParagraph &&
            !startsNonTableBlock(quoted, true) &&
            tableAt(lines, i) === null &&
            !/^ {0,3}=+[ \t]*$/.test(quoted.text)
          ) {
            inner.push(quoted);
            continue;
          }
          break;
        }
        add({ kind: "quote", blocks: parseBlocks(inner, depth + 1, state) });
        continue;
      }

      const marker = nests ? LIST_PATTERN.exec(body)?.[1] : undefined;
      if (
        marker !== undefined &&
        (paragraph.length === 0 ||
          (body.length > marker.length &&
            (!/^[0-9]/.test(marker) || /^1[.)]$/.test(marker))))
      ) {
        flushParagraph();
        const family = marker.at(-1);
        const items: RichBlock[][] = [];
        while (i < lines.length) {
          if (state.nodes > RICH_TEXT_LIMITS.nodes) break;
          const first = lines[i];
          if (first === undefined) break;
          const lead = indentOf(first.text);
          const rest = first.text.slice(lead.length);
          const own =
            lead.width <= 3 && !RULE_PATTERN.test(rest)
              ? LIST_PATTERN.exec(rest)?.[1]
              : undefined;
          if (own === undefined || own.at(-1) !== family) break;
          const gap = indentOf(rest.slice(own.length));
          const pad =
            gap.width >= 1 &&
            gap.width <= 4 &&
            rest.length > own.length + gap.length
              ? gap.width
              : 1;
          const column = lead.width + own.length + pad;
          const skip = Math.min(
            first.text.length,
            lead.length + own.length + (pad === gap.width ? gap.length : 1),
          );
          const inner: SourceLine[] = [
            { text: first.text.slice(skip), start: first.start + skip },
          ];
          let lastHadParagraph =
            inner[0] !== undefined &&
            inner[0].text.trim() !== "" &&
            !startsNonTableBlock(inner[0], true);
          for (i += 1; i < lines.length; i += 1) {
            const next = lines[i];
            if (next === undefined) break;
            const blank = next.text.trim() === "";
            if (!blank && indentOf(next.text).width >= column) {
              const dedented = dedent(next, column);
              inner.push(dedented);
              lastHadParagraph = !startsNonTableBlock(dedented, true);
              continue;
            }
            if (blank) {
              const following = lines[i + 1];
              if (
                following === undefined ||
                following.text.trim() === "" ||
                indentOf(following.text).width < column
              ) {
                break;
              }
              inner.push({ text: "", start: next.start });
              lastHadParagraph = false;
              continue;
            }
            if (
              lastHadParagraph &&
              !startsNonTableBlock(next, true) &&
              tableAt(lines, i) === null &&
              !/^ {0,3}=+[ \t]*$/.test(next.text)
            ) {
              inner.push(next);
              continue;
            }
            break;
          }
          state.nodes += 1;
          items.push(parseBlocks(inner, depth + 1, state));
          while (
            lines[i]?.text.trim() === "" &&
            LIST_PATTERN.test(lines[i + 1]?.text.trimStart() ?? "")
          ) {
            i += 1;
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
          if (state.nodes > RICH_TEXT_LIMITS.nodes) break;
          const row = lines[i];
          if (row === undefined || startsNonTableBlock(row, nests)) break;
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
        add({ kind: "table", align: table.align, header, rows });
        continue;
      }
    }

    paragraph.push(line);
    i += 1;
  }

  flushParagraph();
  return out;
}
