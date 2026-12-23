import { parseRichText } from "./rich-text";
import {
  DEFAULT_WORKSPACE_ORIGINS,
  formatSmartLinkLabel,
  shortenUrlLabel,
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
const UNSAFE_MARKDOWN_LINK_RE =
  /\[([^\]]+)\]\(\s*(?:javascript|data|vbscript|file):[^)]*\)/gi;

function stripDisallowedPreviewChars(value: string): string {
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
    if (parts.length > 0) {
      return { source: parts.join("\n\n"), redacted: false };
    }
    return { source: "", redacted: hasRedacted };
  }
  return { source: text ?? "", redacted: false };
}

function flattenPhrases(phrases: readonly RichPhrase[]): string {
  const out: string[] = [];
  for (const node of phrases) {
    switch (node.kind) {
      case "text":
      case "code":
        out.push(node.text);
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        out.push(flattenPhrases(node.children));
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
  return out.join("");
}

function flattenInlines(inlines: readonly RichInline[]): string {
  const out: string[] = [];
  for (const node of inlines) {
    switch (node.kind) {
      case "text":
      case "code":
        out.push(node.text);
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        out.push(flattenInlines(node.children));
        break;
      case "external_link": {
        const label = flattenPhrases(node.children).trim();
        const isBare =
          node.hostHint === undefined &&
          (label === "" ||
            label === node.href ||
            label === shortenUrlLabel(node.href));
        out.push(isBare ? formatSmartLinkLabel(node.href).label : label);
        break;
      }
      case "workspace_link": {
        const label = flattenPhrases(node.children).trim();
        out.push(label === "" ? node.href : label);
        break;
      }
      case "channel_link":
        out.push(node.text);
        break;
      case "mention":
        out.push(node.label);
        break;
      case "status":
        out.push(`[${node.tag}]`);
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
  return out.join("");
}

function collectBlockParts(blocks: readonly RichBlock[], out: string[]): void {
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

function truncateCodePoints(value: string, maxCodePoints: number): string {
  if (maxCodePoints <= 0) return "";
  const points = Array.from(value);
  if (points.length <= maxCodePoints) return value;
  if (maxCodePoints === 1) return "…";
  return `${points.slice(0, maxCodePoints - 1).join("")}…`;
}

export function toPlainMessagePreview(input: PlainMessagePreviewInput): string {
  const extracted = extractRawPreviewSource(input.blocks, input.text);
  if (extracted.redacted) {
    return truncateCodePoints(REDACTED_PREVIEW_TEXT, input.maxCodePoints);
  }
  if (extracted.source.trim() === "") {
    return "";
  }

  const plainMentionLabels = new Map<string, string>();
  if (input.mentions !== undefined) {
    for (const mention of input.mentions) {
      const handle = mention.handle?.trim();
      const label =
        handle !== undefined && handle !== ""
          ? `@${handle}`
          : `@${mention.displayName}`;
      plainMentionLabels.set(mention.participantId, label);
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
  const rawPlain = stripDisallowedPreviewChars(
    parts.join(" ").replace(UNSAFE_MARKDOWN_LINK_RE, "$1"),
  )
    .replace(/\s+/g, " ")
    .trim();

  return truncateCodePoints(rawPlain, input.maxCodePoints);
}
