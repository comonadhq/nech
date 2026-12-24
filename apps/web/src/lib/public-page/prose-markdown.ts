import type { RichAlign } from "@nech/contracts";
import {
  plainText,
  type Inline,
  type LinkTarget,
  type ProseBlock,
} from "./read";

export type AddressOf = (target: LinkTarget) => string;

const ALWAYS = /[\\`*]|<(?=[a-z/!?])/gi;
const EDGE_UNDERSCORE = /(?<![a-z0-9])_|_(?![a-z0-9])/gi;
const DOUBLE_TILDE = /~(?=~)/g;
const LINE_START = /^(?:(\d+)(?=[.)](?:\s|$))|(?=(?:#{1,6}|[-+])(?:\s|$)|>))/;

function escapeText(text: string): string {
  return text
    .replace(ALWAYS, "\\$&")
    .replace(EDGE_UNDERSCORE, "\\_")
    .replace(DOUBLE_TILDE, "\\~");
}

function fenceFor(text: string, shortest: number): string {
  const runs = [...text.matchAll(/`+/g)].map(([run]) => run.length);
  return "`".repeat(Math.max(shortest, ...runs.map((run) => run + 1)));
}

function codeSpan(text: string): string {
  const fence = fenceFor(text, 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

export function codeFence(
  code: string,
  language: string,
  label?: string,
): string {
  const fence = fenceFor(code, 3);
  const info = label === undefined ? language : `${language} ${label}`;
  return `${fence}${info}\n${code}\n${fence}`;
}

export function writeInline(
  inlines: readonly Inline[],
  addressOf: AddressOf,
): string {
  return inlines
    .map((inline): string => {
      switch (inline.kind) {
        case "text":
          return escapeText(inline.text);
        case "code":
          return codeSpan(inline.text);
        case "strong":
          return `**${writeInline(inline.children, addressOf)}**`;
        case "emphasis":
          return `*${writeInline(inline.children, addressOf)}*`;
        case "strikethrough":
          return `~~${writeInline(inline.children, addressOf)}~~`;
        case "citation":
          return `[${inline.mark}]`;
        case "link": {
          const label = plainText(inline.children);
          const address = addressOf(inline.target);
          return address === label || address === `mailto:${label}`
            ? label
            : `[${writeInline(inline.children, addressOf)}](${address})`;
        }
        default:
          return inline satisfies never;
      }
    })
    .join("");
}

const indent = (text: string, width: number) =>
  text.replaceAll("\n", `\n${" ".repeat(width)}`).replace(/ +$/gm, "");

function canFollowText(block: ProseBlock): boolean {
  return block.kind === "list" && (block.start === null || block.start === 1);
}

function writeList(
  items: readonly (readonly ProseBlock[])[],
  start: number | null,
  addressOf: AddressOf,
): string {
  const isTight = items.every(
    ([first, ...others]) =>
      first?.kind === "paragraph" && others.every(canFollowText),
  );
  const gap = isTight ? "\n" : "\n\n";
  return items
    .map((item, index) => {
      const marker = start === null ? "- " : `${start + index}. `;
      const body = item.map((block) => writeBlock(block, addressOf)).join(gap);
      return marker + indent(body, marker.length);
    })
    .join(gap);
}

const RULES: Readonly<Record<Exclude<RichAlign, null>, string>> = {
  left: ":---",
  center: ":---:",
  right: "---:",
};

function writeTable(
  { header, align, rows }: Extract<ProseBlock, { readonly kind: "table" }>,
  addressOf: AddressOf,
): string {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  const write = (cell: readonly Inline[]) =>
    writeInline(cell, addressOf).replaceAll("|", "\\|");
  return [
    line(header.map(write)),
    line(
      header.map((_, index) => {
        const side = align[index] ?? null;
        return side === null ? "---" : RULES[side];
      }),
    ),
    ...rows.map((row) => line(row.map(write))),
  ].join("\n");
}

function writeBlock(block: ProseBlock, addressOf: AddressOf): string {
  switch (block.kind) {
    case "paragraph":
      return writeInline(block.children, addressOf).replace(LINE_START, "$1\\");
    case "subheading":
      return `### ${writeInline(block.heading, addressOf)}`;
    case "quote":
      return writeProse(block.blocks, addressOf)
        .split("\n")
        .map((line) => (line === "" ? ">" : `> ${line}`))
        .join("\n");
    case "list":
      return writeList(block.items, block.start, addressOf);
    case "table":
      return writeTable(block, addressOf);
    default:
      return block satisfies never;
  }
}

export function writeProse(
  blocks: readonly ProseBlock[],
  addressOf: AddressOf,
): string {
  return blocks.map((block) => writeBlock(block, addressOf)).join("\n\n");
}
