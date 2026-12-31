import { isDataBlock } from "./structured-data";
import { parseRichText } from "./rich-text";
import {
  DEFAULT_WORKSPACE_ORIGINS,
  resolveBareSmartLink,
  type RichBlock,
  type RichInline,
  type RichPhrase,
} from "./rich-text-links";

export interface PreviewMentionLike {
  readonly participantId: string;
  readonly displayName: string;
  readonly handle?: string | null | undefined;
}

export interface PlainMessagePreviewInput {
  readonly blocks?: readonly unknown[] | undefined;
  readonly text?: string | undefined;
  readonly mentions?: readonly PreviewMentionLike[] | undefined;
  readonly maxCodePoints: number;
}

const REDACTED_PREVIEW_TEXT = "Message content redacted.";
const UNSAFE_LINK_SCHEME_RE = /^(?:javascript|data|vbscript|file):/i;

function scanUnsafeLinkDestinationEnd(
  value: string,
  openParenIndex: number,
): number | null {
  let cursor = openParenIndex + 1;
  while (cursor < value.length && /\s/.test(value[cursor] ?? "")) {
    cursor += 1;
  }
  if (cursor >= value.length) return null;

  if (value[cursor] === "<") {
    const destStart = cursor + 1;
    let closeAngle = destStart;
    while (closeAngle < value.length) {
      const ch = value[closeAngle] ?? "";
      if (ch === "\n") return null;
      if (ch === "\\" && closeAngle + 1 < value.length) {
        closeAngle += 2;
        continue;
      }
      if (ch === ">") break;
      closeAngle += 1;
    }
    if (value[closeAngle] !== ">") return null;
    const dest = value.slice(destStart, closeAngle).trim();
    if (!UNSAFE_LINK_SCHEME_RE.test(dest)) return null;
    let tail = closeAngle + 1;
    let depth = 1;
    while (tail < value.length && depth > 0) {
      const ch = value[tail] ?? "";
      if (ch === "\\" && tail + 1 < value.length) {
        tail += 2;
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      tail += 1;
    }
    return depth === 0 ? tail : null;
  }

  if (!UNSAFE_LINK_SCHEME_RE.test(value.slice(cursor))) return null;
  let depth = 1;
  while (cursor < value.length && depth > 0) {
    const ch = value[cursor] ?? "";
    if (ch === "\n") return null;
    if (ch === "\\" && cursor + 1 < value.length) {
      cursor += 2;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    cursor += 1;
  }
  return depth === 0 ? cursor : null;
}

function stripUnsafeMarkdownLinksInText(value: string): string {
  if (!value.includes("](")) return value;
  let out = "";
  for (let i = 0; i < value.length;) {
    if (value[i] === "[") {
      let closeBracket = i + 1;
      let bracketDepth = 1;
      while (closeBracket < value.length && bracketDepth > 0) {
        const ch = value[closeBracket] ?? "";
        if (ch === "\\" && closeBracket + 1 < value.length) {
          closeBracket += 2;
          continue;
        }
        if (ch === "[") {
          bracketDepth += 1;
        } else if (ch === "]") {
          bracketDepth -= 1;
          if (bracketDepth === 0) break;
        }
        closeBracket += 1;
      }
      if (
        bracketDepth === 0 &&
        value[closeBracket] === "]" &&
        value[closeBracket + 1] === "("
      ) {
        const end = scanUnsafeLinkDestinationEnd(value, closeBracket + 1);
        if (end !== null) {
          out += stripUnsafeMarkdownLinksInText(
            value.slice(i + 1, closeBracket),
          );
          i = end;
          continue;
        }
      }
    }
    out += value[i] ?? "";
    i += 1;
  }
  return out;
}

export function stripDisallowedPreviewChars(value: string): string {
  let out = "";
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (
      (cp >= 0x00 && cp <= 0x08) ||
      cp === 0x0b ||
      cp === 0x0c ||
      (cp >= 0x0e && cp <= 0x1f) ||
      (cp >= 0x7f && cp <= 0x9f) ||
      cp === 0x061c ||
      cp === 0x200b ||
      cp === 0x200e ||
      cp === 0x200f ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      cp === 0xfeff
    ) {
      continue;
    }
    out += ch;
  }
  return out;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function extractRawPreviewSource(
  blocks: readonly unknown[] | undefined,
  text: string | undefined,
): { readonly source: string; readonly redacted: boolean } {
  if (blocks !== undefined) {
    const parts: string[] = [];
    let hasRedacted = false;
    for (const block of blocks) {
      if (!isObjectRecord(block)) continue;
      if (block.type === "redacted") {
        hasRedacted = true;
      } else if (block.type === "text" && typeof block.text === "string") {
        if (block.text.trim() !== "") {
          parts.push(block.text);
        }
      }
    }
    if (hasRedacted) {
      return { source: "", redacted: true };
    }
    if (parts.length > 0) {
      return { source: parts.join("\n\n"), redacted: false };
    }
    return { source: "", redacted: false };
  }
  return { source: text ?? "", redacted: false };
}

type PreviewPiece =
  | { readonly kind: "raw"; readonly text: string }
  | { readonly kind: "literal"; readonly text: string };

function finalizePreviewPieces(pieces: readonly PreviewPiece[]): string {
  const literalSpans: string[] = [];
  for (const piece of pieces) {
    if (piece.kind === "literal") {
      literalSpans.push(piece.text);
    }
  }
  if (literalSpans.length === 0) {
    return stripUnsafeMarkdownLinksInText(
      pieces.map((piece) => piece.text).join(""),
    );
  }
  const combined = pieces.map((piece) => piece.text).join("");
  let openToken = "\uFDD0";
  while (combined.includes(openToken)) {
    openToken += "\uFDD0";
  }
  let closeToken = "\uFDD1";
  while (combined.includes(closeToken)) {
    closeToken += "\uFDD1";
  }
  let literalIndex = 0;
  const masked = pieces
    .map((piece) => {
      if (piece.kind === "literal") {
        const token = `${openToken}${literalIndex}${closeToken}`;
        literalIndex += 1;
        return token;
      }
      return piece.text;
    })
    .join("");
  const stripped = stripUnsafeMarkdownLinksInText(masked);
  let restored = stripped;
  for (let idx = 0; idx < literalSpans.length; idx += 1) {
    const span = literalSpans[idx];
    if (span !== undefined) {
      restored = restored.replaceAll(
        `${openToken}${idx}${closeToken}`,
        () => span,
      );
    }
  }
  return restored;
}

function collectPhrasePieces(
  phrases: readonly RichPhrase[],
  out: PreviewPiece[],
): void {
  for (const node of phrases) {
    switch (node.kind) {
      case "text":
        out.push({ kind: "raw", text: node.text });
        break;
      case "code":
        out.push({ kind: "literal", text: node.text });
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        collectPhrasePieces(node.children, out);
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
}

function flattenPhrases(phrases: readonly RichPhrase[]): string {
  const pieces: PreviewPiece[] = [];
  collectPhrasePieces(phrases, pieces);
  return finalizePreviewPieces(pieces);
}

function collectInlinePieces(
  inlines: readonly RichInline[],
  out: PreviewPiece[],
): void {
  for (const node of inlines) {
    switch (node.kind) {
      case "text":
        out.push({ kind: "raw", text: node.text });
        break;
      case "code":
        out.push({ kind: "literal", text: node.text });
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        collectInlinePieces(node.children, out);
        break;
      case "external_link": {
        const smart = resolveBareSmartLink(node);
        if (smart !== null) {
          out.push({ kind: "literal", text: smart.label });
        } else {
          const label = flattenPhrases(node.children).trim();
          out.push({ kind: "literal", text: label === "" ? node.href : label });
        }
        break;
      }
      case "workspace_link": {
        const label = flattenPhrases(node.children).trim();
        out.push({ kind: "literal", text: label === "" ? node.href : label });
        break;
      }
      case "channel_link":
        out.push({ kind: "literal", text: node.text });
        break;
      case "mention":
        out.push({ kind: "literal", text: node.label });
        break;
      case "status":
        out.push({ kind: "literal", text: `[${node.tag}]` });
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
}

export function flattenInlines(inlines: readonly RichInline[]): string {
  const pieces: PreviewPiece[] = [];
  collectInlinePieces(inlines, pieces);
  return finalizePreviewPieces(pieces);
}

export function collectBlockParts(
  blocks: readonly RichBlock[],
  out: string[],
): void {
  for (const block of blocks) {
    switch (block.kind) {
      case "paragraph":
      case "heading": {
        const text = flattenInlines(block.children).trim();
        if (text !== "") out.push(text);
        break;
      }
      case "code_block": {
        const text = block.text.trim();
        if (text !== "") out.push(text);
        break;
      }
      case "quote":
        collectBlockParts(block.blocks, out);
        break;
      case "list":
        for (const item of block.items) {
          collectBlockParts(item, out);
        }
        break;
      case "table": {
        const headerParts = block.header
          .map((cell) => flattenInlines(cell).trim())
          .filter((part) => part !== "");
        if (headerParts.length > 0) out.push(headerParts.join(" "));
        for (const row of block.rows) {
          const rowParts = row
            .map((cell) => flattenInlines(cell).trim())
            .filter((part) => part !== "");
          if (rowParts.length > 0) out.push(rowParts.join(" "));
        }
        break;
      }
      case "rule":
        break;
      default: {
        const unhandled: never = block;
        return unhandled;
      }
    }
  }
}

export function truncateCodePoints(
  value: string,
  maxCodePoints: number,
): string {
  if (maxCodePoints <= 0) return "";
  const points = Array.from(value);
  if (points.length <= maxCodePoints) return value;
  if (maxCodePoints === 1) return "…";
  return `${points.slice(0, maxCodePoints - 1).join("")}…`;
}

function toPlainLine(value: string): string {
  return stripDisallowedPreviewChars(value).replace(/\s+/g, " ").trim();
}

export function nameMessageFiles(blocks: readonly unknown[]): string {
  const names = blocks.flatMap((block) =>
    isObjectRecord(block) &&
    block.type === "artefact_ref" &&
    typeof block.filename === "string"
      ? [toPlainLine(block.filename)]
      : [],
  );
  return names.length > 1 ? `${names.length} files` : (names[0] ?? "");
}

export function toPlainMessagePreview(input: PlainMessagePreviewInput): string {
  const extracted = extractRawPreviewSource(input.blocks, input.text);
  if (extracted.redacted) {
    return truncateCodePoints(REDACTED_PREVIEW_TEXT, input.maxCodePoints);
  }
  if (extracted.source.trim() === "") {
    const card = input.blocks?.find(isDataBlock);
    return truncateCodePoints(
      card
        ? (card.title ?? "Structured data")
        : nameMessageFiles(input.blocks ?? []),
      input.maxCodePoints,
    );
  }

  const plainMentionLabels = new Map<string, string>();
  if (input.mentions !== undefined) {
    for (const mention of input.mentions) {
      const handle = mention.handle?.trim();
      const displayName = mention.displayName.trim();
      const label =
        handle !== undefined && handle !== ""
          ? `@${handle}`
          : displayName !== ""
            ? `@${displayName}`
            : undefined;
      if (label !== undefined) {
        plainMentionLabels.set(mention.participantId.toLowerCase(), label);
      }
    }
  }

  const doc = parseRichText({
    text: extracted.source,
    policy: {
      allowInternalWorkspaceLinks: false,
      workspaceOrigins: DEFAULT_WORKSPACE_ORIGINS,
      plainMentionLabels,
    },
  });

  const parts: string[] = [];
  collectBlockParts(doc.blocks, parts);
  return truncateCodePoints(toPlainLine(parts.join(" ")), input.maxCodePoints);
}
