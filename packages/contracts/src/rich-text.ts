import { parseBlocks, splitSourceLines } from "./rich-text-blocks";
import {
  pushTextRun,
  sanitizePlainMentionIds,
  type ParseBudgetState,
} from "./rich-text-inline";
import {
  DEFAULT_WORKSPACE_ORIGINS,
  isWorkflowStatusTag,
  resolveRichLink,
  RICH_TEXT_LIMITS,
  sanitizeLinkLabelText,
  shortenUrlLabel,
  WORKFLOW_STATUS_TAGS,
  type ExternalHref,
  type RichAlign,
  type RichBlock,
  type RichCell,
  type RichCodeSpan,
  type RichInline,
  type RichLinkDecision,
  type RichMark,
  type RichMentionAtom,
  type RichPhrase,
  type RichTextInput,
  type RichTextPolicy,
  type RichTextRun,
  type WorkflowStatusTag,
  type WorkspaceHref,
} from "./rich-text-links";

export {
  DEFAULT_WORKSPACE_ORIGINS,
  isWorkflowStatusTag,
  resolveRichLink,
  RICH_TEXT_LIMITS,
  sanitizeLinkLabelText,
  shortenUrlLabel,
  WORKFLOW_STATUS_TAGS,
  type ExternalHref,
  type RichAlign,
  type RichBlock,
  type RichCell,
  type RichCodeSpan,
  type RichInline,
  type RichLinkDecision,
  type RichMark,
  type RichMentionAtom,
  type RichPhrase,
  type RichTextInput,
  type RichTextPolicy,
  type RichTextRun,
  type WorkflowStatusTag,
  type WorkspaceHref,
};

export interface RichTextDocument {
  readonly mode: "rich" | "plain";
  readonly blocks: readonly RichBlock[];
}

function plainDocument(
  text: string,
  atoms: readonly RichMentionAtom[],
  policy: RichTextPolicy,
): RichTextDocument {
  const children: RichInline[] = [];
  if (policy.allowInternalWorkspaceLinks) {
    let cursor = 0;
    for (const atom of atoms) {
      pushTextRun(
        children,
        sanitizePlainMentionIds(text.slice(cursor, atom.start), policy) +
          atom.label,
      );
      cursor = atom.end;
    }
    pushTextRun(children, sanitizePlainMentionIds(text.slice(cursor), policy));
  } else {
    pushTextRun(children, sanitizePlainMentionIds(text, policy));
  }
  return {
    mode: "plain",
    blocks: children.length === 0 ? [] : [{ kind: "paragraph", children }],
  };
}

function parseRichTextWithBudget(
  input: RichTextInput,
  budgetUsed: { nodes: number },
  allowLeadingStatus: boolean,
): RichTextDocument {
  const atoms = input.policy.allowInternalWorkspaceLinks
    ? input.policy.mentions
    : [];
  if (budgetUsed.nodes >= RICH_TEXT_LIMITS.nodes) {
    return plainDocument(input.text, atoms, input.policy);
  }
  const state: ParseBudgetState = {
    nodes: budgetUsed.nodes,
    atom: 0,
    leading: allowLeadingStatus,
    atoms,
    policy: input.policy,
  };
  const blocks = parseBlocks(splitSourceLines(input.text), 0, state);
  budgetUsed.nodes = state.nodes;
  if (state.nodes > RICH_TEXT_LIMITS.nodes) {
    return plainDocument(input.text, atoms, input.policy);
  }
  return { mode: "rich", blocks };
}

export function parseRichText(input: RichTextInput): RichTextDocument {
  return parseRichTextWithBudget(input, { nodes: 0 }, true);
}

export interface RichMessageBlockInput {
  readonly text: string;
  readonly policy: RichTextPolicy;
}

export function parseRichMessageBlocks(
  inputs: readonly RichMessageBlockInput[],
): readonly RichTextDocument[] {
  const budget = { nodes: 0 };
  let allowLeadingStatus = true;
  return inputs.map((input) => {
    const doc = parseRichTextWithBudget(input, budget, allowLeadingStatus);
    if (input.text.trim() !== "") {
      allowLeadingStatus = false;
    }
    return doc;
  });
}

function collectInlineMentions(
  inlines: readonly RichInline[],
  out: Set<string>,
): void {
  for (const node of inlines) {
    switch (node.kind) {
      case "mention":
        out.add(node.participantId);
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        collectInlineMentions(node.children, out);
        break;
      case "text":
      case "code":
      case "external_link":
      case "workspace_link":
      case "channel_link":
      case "status":
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
}

function collectBlockMentions(
  blocks: readonly RichBlock[],
  out: Set<string>,
): void {
  for (const block of blocks) {
    switch (block.kind) {
      case "paragraph":
      case "heading":
        collectInlineMentions(block.children, out);
        break;
      case "quote":
        collectBlockMentions(block.blocks, out);
        break;
      case "list":
        for (const item of block.items) {
          collectBlockMentions(item, out);
        }
        break;
      case "table":
        for (const cell of block.header) {
          collectInlineMentions(cell, out);
        }
        for (const row of block.rows) {
          for (const cell of row) {
            collectInlineMentions(cell, out);
          }
        }
        break;
      case "code_block":
      case "rule":
        break;
      default: {
        const unhandled: never = block;
        return unhandled;
      }
    }
  }
}

export function collectRenderedMentionIds(
  documents: readonly (RichTextDocument | null)[],
): ReadonlySet<string> {
  const linked = new Set<string>();
  for (const doc of documents) {
    if (doc === null) continue;
    collectBlockMentions(doc.blocks, linked);
  }
  return linked;
}
