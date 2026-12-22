import {
  scanInlineMentions,
  type InlineMentionScan,
  type InlineMentionSpan,
  type MessageMentionDto,
} from "@nech/contracts";
import { isRecord } from "./shared";

export interface MentionViewInput {
  readonly blocks: readonly unknown[];
  readonly mentions: readonly MessageMentionDto[];
}

export interface ScannedMentionView extends MentionViewInput {
  readonly scan: InlineMentionScan;
}

export type MentionLinkDecision = Omit<InlineMentionSpan, "token"> &
  (
    | { readonly kind: "plain"; readonly label: string | null }
    | {
        readonly kind: "link";
        readonly participantId: string;
        readonly label: string;
      }
  );

export interface LinkedMentionView {
  readonly blocks: readonly unknown[];
  readonly decisions: readonly MentionLinkDecision[];
}

export type MessageTextSegment =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "mention";
      readonly text: string;
      readonly participantId: string;
      readonly label: string;
    };

export type MessageTextSegments = readonly (readonly MessageTextSegment[])[];

export function scanMentionView(input: MentionViewInput): ScannedMentionView {
  return { ...input, scan: scanInlineMentions(input.blocks) };
}

export function linkMentionView({
  blocks,
  mentions,
  scan,
}: ScannedMentionView): LinkedMentionView {
  const decisions = scan.spans.map(
    ({ token, ...position }): MentionLinkDecision => {
      const target =
        token.kind === "id"
          ? mentions.find(
              (entry) => entry.participantId === token.participantId,
            )
          : mentions.find((entry) => entry.handle === token.handle);
      if (target && target.handle !== null) {
        return {
          ...position,
          kind: "link",
          participantId: target.participantId,
          label: "@" + target.handle,
        };
      }
      return {
        ...position,
        kind: "plain",
        label: target && token.kind === "id" ? "@Former Member" : null,
      };
    },
  );
  return { blocks, decisions };
}

export function segmentMentionView({
  blocks,
  decisions,
}: LinkedMentionView): MessageTextSegments {
  const byBlock = new Map<number, MentionLinkDecision[]>();
  for (const decision of decisions) {
    const group = byBlock.get(decision.blockIndex);
    if (group) {
      group.push(decision);
    } else {
      byBlock.set(decision.blockIndex, [decision]);
    }
  }
  return blocks.map((block, index) => {
    if (
      !isRecord(block) ||
      block.type !== "text" ||
      typeof block.text !== "string"
    )
      return [];
    const segments: MessageTextSegment[] = [];
    let cursor = 0;
    for (const decision of byBlock.get(index) ?? []) {
      if (decision.kind === "plain" && decision.label === null) continue;
      if (cursor < decision.start)
        segments.push({
          kind: "text",
          text: block.text.slice(cursor, decision.start),
        });
      const text = block.text.slice(decision.start, decision.end);
      if (decision.kind === "link") {
        segments.push({
          kind: "mention",
          text,
          participantId: decision.participantId,
          label: decision.label,
        });
      } else {
        segments.push({ kind: "text", text: decision.label ?? text });
      }
      cursor = decision.end;
    }
    if (cursor < block.text.length)
      segments.push({ kind: "text", text: block.text.slice(cursor) });
    return segments;
  });
}

export function renderMessageMentions(
  input: MentionViewInput,
): MessageTextSegments {
  return segmentMentionView(linkMentionView(scanMentionView(input)));
}

export { renderMessageMentions as segmentMessageText };

export function unlinkedMentionChips(
  mentions: readonly MessageMentionDto[],
  segments: MessageTextSegments,
): readonly MessageMentionDto[] {
  const linked = new Set<string>();
  for (const block of segments) {
    for (const segment of block) {
      if (segment.kind === "mention") linked.add(segment.participantId);
    }
  }
  return mentions.filter(
    (mention) =>
      mention.source === "explicit" && !linked.has(mention.participantId),
  );
}

export function unlinkedStoredMentions(
  mentions: readonly MessageMentionDto[],
  linkedParticipantIds: ReadonlySet<string>,
): readonly MessageMentionDto[] {
  return mentions.filter(
    (mention) => !linkedParticipantIds.has(mention.participantId),
  );
}
