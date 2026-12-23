"use client";

import {
  formatSmartLinkLabel,
  shortenUrlLabel,
  type RichInline,
  type SmartLinkLabel,
  type WorkflowStatusTag,
} from "@nech/contracts";
import { Badge, HarnessIcon, LinkSiteIcon, type BadgeProps } from "@nech/ui";
import Link from "next/link";
import * as React from "react";

export interface RichMentionParticipantInfo {
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly primaryProvider?: string | null | undefined;
}

export function isAgentLikeParticipant(
  info: RichMentionParticipantInfo | undefined,
): info is RichMentionParticipantInfo {
  return (
    info !== undefined && (info.kind === "agent" || info.kind === "service")
  );
}

export function indexMentionParticipants(
  participants:
    | readonly (RichMentionParticipantInfo & {
        readonly participantId: string;
      })[]
    | undefined,
): ReadonlyMap<string, RichMentionParticipantInfo> | undefined {
  if (participants === undefined || participants.length === 0) return undefined;
  return new Map(participants.map((p) => [p.participantId, p]));
}

export interface RichInlineRenderContext {
  readonly surface?: "member" | "guest" | undefined;
  readonly participantsById?:
    ReadonlyMap<string, RichMentionParticipantInfo> | undefined;
}

function statusTagTone(tag: WorkflowStatusTag): BadgeProps["tone"] {
  switch (tag) {
    case "BLOCKED":
      return "danger";
    case "QUESTION":
      return "warning";
    case "MERGED":
    case "RELEASED":
    case "DONE":
      return "success";
    case "START":
    case "PLAN":
    case "PR":
    case "REVIEW":
    case "CI":
      return "accent";
    default: {
      const unhandled: never = tag;
      return unhandled;
    }
  }
}

function resolveBareSmartLink(
  node: Extract<RichInline, { readonly kind: "external_link" }>,
): SmartLinkLabel | null {
  if (node.hostHint !== undefined || node.children.length !== 1) return null;
  const first = node.children[0];
  if (first === undefined || first.kind !== "text") return null;
  if (first.text !== shortenUrlLabel(node.href) && first.text !== node.href) {
    return null;
  }
  const smart = formatSmartLinkLabel(node.href);
  if (smart.kind === "mailto" || smart.kind === "raw") return null;
  return smart;
}

export function renderRichInlines(
  nodes: readonly RichInline[],
  keyPrefix: string,
  context?: RichInlineRenderContext,
): React.ReactNode {
  const surface = context?.surface ?? "member";
  const iconColorMode = surface === "guest" ? "monochrome" : "brand";
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.kind) {
      case "text":
        return <React.Fragment key={key}>{node.text}</React.Fragment>;
      case "code":
        return (
          <code
            key={key}
            className="break-words rounded border border-edge bg-surface-subtle px-1 py-0.5 font-mono text-[0.85em] text-ink"
          >
            {node.text}
          </code>
        );
      case "strong":
        return (
          <strong key={key} className="font-semibold text-ink">
            {renderRichInlines(node.children, key, context)}
          </strong>
        );
      case "emphasis":
        return (
          <em key={key} className="italic">
            {renderRichInlines(node.children, key, context)}
          </em>
        );
      case "strikethrough":
        return (
          <del key={key} className="text-ink-muted line-through">
            {renderRichInlines(node.children, key, context)}
          </del>
        );
      case "external_link": {
        const smart = resolveBareSmartLink(node);
        if (smart !== null) {
          return (
            <a
              key={key}
              href={node.href}
              target="_blank"
              rel="noopener noreferrer"
              title={node.href}
              data-testid="external-link"
              data-smart-link={smart.kind}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-edge bg-surface-subtle px-1.5 py-0.5 align-baseline font-medium text-accent no-underline hover:border-accent hover:bg-accent-subtle hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <LinkSiteIcon
                href={node.href}
                surface={surface}
                colorMode={iconColorMode}
                className="h-3.5 w-3.5 shrink-0"
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {smart.label}
              </span>
            </a>
          );
        }
        return (
          <React.Fragment key={key}>
            <a
              href={node.href}
              target="_blank"
              rel="noopener noreferrer"
              title={node.href}
              data-testid="external-link"
              className="break-all font-medium text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <LinkSiteIcon
                href={node.href}
                surface={surface}
                colorMode={iconColorMode}
                className="mr-1 inline-block h-3.5 w-3.5 align-[-0.18em]"
              />
              {renderRichInlines(node.children, key, context)}
            </a>
            {node.hostHint !== undefined ? (
              <span
                data-testid="link-host-hint"
                className="ml-1 break-all font-mono text-xs text-ink-muted"
              >
                ({node.hostHint})
              </span>
            ) : null}
          </React.Fragment>
        );
      }
      case "workspace_link":
        return (
          <React.Fragment key={key}>
            <Link
              href={node.href}
              prefetch={false}
              title={node.href}
              data-testid="workspace-link"
              className="break-all font-medium text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {renderRichInlines(node.children, key, context)}
            </Link>
            {node.hostHint !== undefined ? (
              <span
                data-testid="link-host-hint"
                className="ml-1 break-all font-mono text-xs text-ink-muted"
              >
                ({node.hostHint})
              </span>
            ) : null}
          </React.Fragment>
        );
      case "channel_link":
        return (
          <Link
            key={key}
            href={node.href}
            prefetch={false}
            data-testid="channel-link"
            className="break-all rounded bg-accent-subtle px-1 font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {node.text}
          </Link>
        );
      case "mention": {
        const mentionParticipant =
          surface === "guest"
            ? undefined
            : context?.participantsById?.get(node.participantId);
        return (
          <Link
            key={key}
            href={node.href}
            prefetch={false}
            data-testid="mention-link"
            className="inline-flex max-w-full items-center gap-1 rounded bg-accent-subtle px-1.5 py-0.5 align-baseline font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {isAgentLikeParticipant(mentionParticipant) ? (
              <HarnessIcon
                harness={mentionParticipant.primaryProvider}
                colorMode="brand"
                surface="member"
                className="h-3.5 w-3.5 shrink-0"
              />
            ) : null}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {node.label}
            </span>
          </Link>
        );
      }
      case "status":
        return (
          <Badge
            key={key}
            tone={statusTagTone(node.tag)}
            data-testid="status-tag"
            className="align-baseline font-mono"
          >
            [{node.tag}]
          </Badge>
        );
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  });
}
