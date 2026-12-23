"use client";

import type { RichInline, WorkflowStatusTag } from "@nech/contracts";
import { Badge, type BadgeProps } from "@nech/ui";
import Link from "next/link";
import * as React from "react";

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

export function renderRichInlines(
  nodes: readonly RichInline[],
  keyPrefix: string,
): React.ReactNode {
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
            {renderRichInlines(node.children, key)}
          </strong>
        );
      case "emphasis":
        return (
          <em key={key} className="italic">
            {renderRichInlines(node.children, key)}
          </em>
        );
      case "strikethrough":
        return (
          <del key={key} className="text-ink-muted line-through">
            {renderRichInlines(node.children, key)}
          </del>
        );
      case "external_link":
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
              {renderRichInlines(node.children, key)}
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
              {renderRichInlines(node.children, key)}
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
      case "mention":
        return (
          <Link
            key={key}
            href={node.href}
            prefetch={false}
            data-testid="mention-link"
            className="break-words font-medium text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {node.label}
          </Link>
        );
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
