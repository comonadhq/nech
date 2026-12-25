import {
  collectRenderedMentionIds,
  parseRichMessageBlocks,
  type ArtefactRefBlockDto,
  type MessageMentionDto,
  type RichMentionAtom,
  type RichTextDocument,
  type RichTextInput,
  type RichTextPolicy,
} from "@nech/contracts";
import {
  linkMentionView,
  scanMentionView,
  unlinkedStoredMentions,
} from "./mention-render";
import { isRecord } from "./shared";
import type { WebStoredBlock } from "./workspace-shell-model";

export type RichMessageSurfaceInput =
  | {
      readonly kind: "workspace";
      readonly workspaceSlug: string;
      readonly workspaceOrigins: readonly string[];
      readonly accessibleChannelSlugs: readonly string[];
      readonly linkMentions: boolean;
    }
  | {
      readonly kind: "guest";
      readonly workspaceOrigins: readonly string[];
      readonly hasResolvedOrigin?: boolean | undefined;
    };

export interface BuildRichMessageInput {
  readonly cacheId?: string | undefined;
  readonly blocks: readonly unknown[];
  readonly mentions: readonly MessageMentionDto[];
  readonly surface: RichMessageSurfaceInput;
}

export interface RichMessageView {
  readonly documents: readonly (RichTextDocument | null)[];
  readonly unlinkedChips: readonly MessageMentionDto[];
}

interface CachedRichMessageEntry {
  readonly signature: string;
  readonly weight: number;
  readonly view: RichMessageView;
}

const MAX_CACHE_ENTRIES = 250;
const MAX_CACHE_WEIGHT = 2_000_000;

export function richTextDocumentAt(
  documents: readonly (RichTextDocument | null)[],
  index: number,
  fallbackText: string,
): RichTextDocument {
  return (
    documents[index] ?? {
      mode: "plain",
      blocks: [
        {
          kind: "paragraph",
          children: [{ kind: "text", text: fallbackText }],
        },
      ],
    }
  );
}

function extractTextBlock(block: unknown): string | null {
  if (
    isRecord(block) &&
    block.type === "text" &&
    typeof block.text === "string"
  ) {
    return block.text;
  }
  return null;
}

function buildPlainMentionLabels(
  mentions: readonly MessageMentionDto[],
): ReadonlyMap<string, string> | undefined {
  if (mentions.length === 0) return undefined;
  const labels = new Map<string, string>();
  for (const mention of mentions) {
    const label =
      mention.handle !== null
        ? `@${mention.handle}`
        : mention.displayName !== ""
          ? `@${mention.displayName}`
          : "@Former Member";
    labels.set(mention.participantId.toLowerCase(), label);
  }
  return labels;
}

function surfaceSignature(surface: RichMessageSurfaceInput): string {
  const origins = [...surface.workspaceOrigins].sort().join(",");
  if (surface.kind === "guest") {
    return `guest|${surface.hasResolvedOrigin === false ? "0" : "1"}|${origins}`;
  }
  const slugs = [...surface.accessibleChannelSlugs]
    .map((slug) => slug.toLowerCase())
    .sort()
    .join(",");
  return `workspace|${surface.workspaceSlug}|${surface.linkMentions ? "1" : "0"}|${origins}|${slugs}`;
}

function mentionsSignature(mentions: readonly MessageMentionDto[]): string {
  if (mentions.length === 0) return "";
  return mentions
    .map(
      (mention) =>
        `${mention.participantId}:${mention.handle ?? ""}:${mention.displayName}:${mention.source}`,
    )
    .join(";");
}

function blocksSignature(blocks: readonly unknown[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    const text = extractTextBlock(block);
    if (text !== null) {
      parts.push(`t:${text.length}:${text}`);
    } else if (isRecord(block) && typeof block.type === "string") {
      parts.push(`o:${block.type}`);
    } else {
      parts.push("u");
    }
  }
  return parts.join("\u0000");
}

function computeRichMessageView(
  input: BuildRichMessageInput,
  parseBlocks: typeof parseRichMessageBlocks,
): RichMessageView {
  const plainMentionLabels = buildPlainMentionLabels(input.mentions);
  const atomsByBlock = new Map<number, RichMentionAtom[]>();

  if (
    input.surface.kind === "workspace" &&
    input.surface.linkMentions &&
    input.mentions.length > 0
  ) {
    const linked = linkMentionView(
      scanMentionView({ blocks: input.blocks, mentions: input.mentions }),
    );
    for (const decision of linked.decisions) {
      let atom: RichMentionAtom | null = null;
      if (decision.kind === "link") {
        atom = {
          start: decision.start,
          end: decision.end,
          label: decision.label,
          participantId: decision.participantId,
        };
      } else if (decision.label !== null) {
        atom = {
          start: decision.start,
          end: decision.end,
          label: decision.label,
          participantId: null,
        };
      }
      if (atom === null) continue;
      const existing = atomsByBlock.get(decision.blockIndex);
      if (existing !== undefined) {
        existing.push(atom);
      } else {
        atomsByBlock.set(decision.blockIndex, [atom]);
      }
    }
  }

  const accessibleSet =
    input.surface.kind === "workspace"
      ? new Set(
          input.surface.accessibleChannelSlugs.map((slug) =>
            slug.toLowerCase(),
          ),
        )
      : null;

  const textIndices: number[] = [];
  const parseInputs: RichTextInput[] = [];

  for (const [index, block] of input.blocks.entries()) {
    const text = extractTextBlock(block);
    if (text === null) continue;
    textIndices.push(index);
    const policy: RichTextPolicy =
      input.surface.kind === "guest"
        ? {
            allowInternalWorkspaceLinks: false,
            workspaceOrigins: input.surface.workspaceOrigins,
            hasResolvedOrigin: input.surface.hasResolvedOrigin,
            plainMentionLabels,
          }
        : {
            allowInternalWorkspaceLinks: true,
            workspaceOrigins: input.surface.workspaceOrigins,
            workspaceSlug: input.surface.workspaceSlug,
            accessibleChannelSlugs: accessibleSet ?? new Set<string>(),
            mentions: atomsByBlock.get(index) ?? [],
            hideRawMentionIds: !input.surface.linkMentions,
            plainMentionLabels,
          };
    parseInputs.push({ text, policy });
  }

  const parsedDocs = parseInputs.length > 0 ? parseBlocks(parseInputs) : [];
  const documents: (RichTextDocument | null)[] = input.blocks.map(() => null);
  for (const [parsedIndex, blockIndex] of textIndices.entries()) {
    documents[blockIndex] = parsedDocs[parsedIndex] ?? null;
  }

  const unlinkedChips =
    input.surface.kind === "workspace" && input.surface.linkMentions
      ? unlinkedStoredMentions(
          input.mentions,
          collectRenderedMentionIds(documents),
        )
      : [];

  return { documents, unlinkedChips };
}

export function createRichMessageBuilder(
  parseBlocks: typeof parseRichMessageBlocks = parseRichMessageBlocks,
): (input: BuildRichMessageInput) => RichMessageView {
  const cache = new Map<string, CachedRichMessageEntry>();
  let totalWeight = 0;

  return (input: BuildRichMessageInput): RichMessageView => {
    if (input.cacheId === undefined) {
      return computeRichMessageView(input, parseBlocks);
    }
    const signature = [
      surfaceSignature(input.surface),
      mentionsSignature(input.mentions),
      blocksSignature(input.blocks),
    ].join("\u0001");
    const cached = cache.get(input.cacheId);
    if (cached !== undefined && cached.signature === signature) {
      cache.delete(input.cacheId);
      cache.set(input.cacheId, cached);
      return cached.view;
    }
    const view = computeRichMessageView(input, parseBlocks);
    if (cached !== undefined) {
      totalWeight -= cached.weight;
      cache.delete(input.cacheId);
    }
    const weight = signature.length;
    if (weight <= MAX_CACHE_WEIGHT) {
      while (
        cache.size >= MAX_CACHE_ENTRIES ||
        totalWeight + weight > MAX_CACHE_WEIGHT
      ) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey === undefined) break;
        const oldest = cache.get(oldestKey);
        if (oldest !== undefined) totalWeight -= oldest.weight;
        cache.delete(oldestKey);
      }
      cache.set(input.cacheId, { signature, weight, view });
      totalWeight += weight;
    }
    return view;
  };
}

export const buildRichMessageView = createRichMessageBuilder();

export interface FileEntry {
  readonly block: ArtefactRefBlockDto;
  readonly index: number;
}

export type BlockBesideFiles = Exclude<
  WebStoredBlock,
  { readonly type: "artefact_ref" }
>;

export type MessageBlockRun =
  | {
      readonly kind: "text_run";
      readonly startIndex: number;
      readonly entries: readonly {
        readonly block: BlockBesideFiles;
        readonly index: number;
      }[];
      readonly signature: string;
    }
  | { readonly kind: "file_run"; readonly files: readonly FileEntry[] }
  | {
      readonly kind: "block";
      readonly block: BlockBesideFiles;
      readonly index: number;
    };

export function groupMessageBlockRuns(
  blocks: readonly WebStoredBlock[],
): readonly MessageBlockRun[] {
  const runs: MessageBlockRun[] = [];
  let currentEntries: {
    readonly block: BlockBesideFiles;
    readonly index: number;
  }[] = [];
  let currentTexts: string[] = [];

  const flush = (): void => {
    const first = currentEntries[0];
    if (first === undefined) return;
    runs.push({
      kind: "text_run",
      startIndex: first.index,
      entries: currentEntries,
      signature: currentTexts.join("\u0000"),
    });
    currentEntries = [];
    currentTexts = [];
  };

  for (const [index, block] of blocks.entries()) {
    if (block.type === "text") {
      currentEntries.push({ block, index });
      currentTexts.push(block.text);
    } else if (block.type === "artefact_ref") {
      flush();
      const last = runs.at(-1);
      const before = last?.kind === "file_run" ? last.files : [];
      if (before.length > 0) runs.pop();
      runs.push({ kind: "file_run", files: [...before, { block, index }] });
    } else {
      flush();
      runs.push({ kind: "block", block, index });
    }
  }
  flush();
  return runs;
}
