"use client";

import type {
  RichAlign,
  RichBlock,
  RichInline,
  RichTextDocument,
} from "@nech/contracts";
import { CopyCodeBlock, ScrollRegion, Separator } from "@nech/ui";
import type * as React from "react";
import {
  renderRichInlines,
  type RichInlineRenderContext,
  type RichMentionParticipantInfo,
} from "./rich-inline";

function headingClass(level: number): string {
  if (level <= 1) {
    return "whitespace-pre-wrap break-words text-base font-semibold text-ink";
  }
  if (level === 2) {
    return "whitespace-pre-wrap break-words text-sm font-semibold text-ink";
  }
  return "whitespace-pre-wrap break-words text-sm font-semibold text-ink-secondary";
}

function tableAlignClass(align: RichAlign): string {
  switch (align) {
    case "center":
      return "text-center";
    case "right":
      return "text-right";
    case "left":
    case null:
      return "text-left";
    default: {
      const unhandled: never = align;
      return unhandled;
    }
  }
}

function hasVisibleInline(nodes: readonly RichInline[]): boolean {
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
      case "code":
        if (node.text.trim() !== "") return true;
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
      case "external_link":
      case "workspace_link":
        if (hasVisibleInline(node.children)) return true;
        break;
      case "channel_link":
      case "mention":
      case "status":
        return true;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
  return false;
}

function renderRichBlocks(
  blocks: readonly RichBlock[],
  keyPrefix: string,
  context?: RichInlineRenderContext,
): React.ReactNode {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (block.kind) {
      case "paragraph":
        return (
          <p
            key={key}
            className="whitespace-pre-wrap break-words leading-relaxed"
          >
            {renderRichInlines(block.children, key, context)}
          </p>
        );
      case "heading":
        return (
          <p
            key={key}
            data-rich-heading={block.level}
            className={headingClass(block.level)}
          >
            {renderRichInlines(block.children, key, context)}
          </p>
        );
      case "code_block": {
        const hasExtraInfo =
          block.info !== null && block.info !== block.language;
        const label = hasExtraInfo ? block.info : "Code";
        const language = hasExtraInfo
          ? undefined
          : (block.language ?? undefined);
        return (
          <CopyCodeBlock
            key={key}
            label={label}
            language={language}
            code={block.text}
            className="my-1.5"
          />
        );
      }
      case "quote":
        return (
          <blockquote
            key={key}
            className="space-y-1.5 border-l-2 border-edge-strong pl-3 text-ink-secondary"
          >
            {renderRichBlocks(block.blocks, key, context)}
          </blockquote>
        );
      case "list": {
        const items = block.items.map((item, itemIndex) => (
          <li key={`${key}-i-${itemIndex}`} className="space-y-1">
            {renderRichBlocks(item, `${key}-i-${itemIndex}`, context)}
          </li>
        ));
        if (block.start === null) {
          return (
            <ul key={key} className="list-disc space-y-1 pl-5">
              {items}
            </ul>
          );
        }
        return (
          <ol
            key={key}
            start={block.start}
            className="list-decimal space-y-1 pl-5"
          >
            {items}
          </ol>
        );
      }
      case "table":
        return (
          <ScrollRegion
            key={key}
            label="Message table"
            className="my-1.5 border border-edge bg-surface"
          >
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-edge bg-surface-subtle">
                  {block.header.map((cell, colIndex) => {
                    const alignClass = tableAlignClass(
                      block.align[colIndex] ?? null,
                    );
                    if (!hasVisibleInline(cell)) {
                      return (
                        <td
                          key={`${key}-h-${colIndex}`}
                          className={`px-2.5 py-1.5 font-semibold text-ink ${alignClass}`}
                        />
                      );
                    }
                    return (
                      <th
                        key={`${key}-h-${colIndex}`}
                        scope="col"
                        className={`px-2.5 py-1.5 font-semibold text-ink ${alignClass}`}
                      >
                        {renderRichInlines(
                          cell,
                          `${key}-h-${colIndex}`,
                          context,
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => {
                  const missingCols = Math.max(
                    0,
                    block.header.length - row.length,
                  );
                  return (
                    <tr
                      key={`${key}-r-${rowIndex}`}
                      className="border-b border-edge last:border-b-0"
                    >
                      {row.map((cell, colIndex) => (
                        <td
                          key={`${key}-r-${rowIndex}-c-${colIndex}`}
                          className={`px-2.5 py-1.5 align-top text-ink ${tableAlignClass(block.align[colIndex] ?? null)}`}
                        >
                          {renderRichInlines(
                            cell,
                            `${key}-r-${rowIndex}-c-${colIndex}`,
                            context,
                          )}
                        </td>
                      ))}
                      {missingCols > 0 ? (
                        <td
                          key={`${key}-r-${rowIndex}-pad`}
                          colSpan={missingCols}
                          className="px-2.5 py-1.5"
                        />
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollRegion>
        );
      case "rule":
        return <Separator key={key} className="my-2" />;
      default: {
        const unhandled: never = block;
        return unhandled;
      }
    }
  });
}

export interface RichTextViewProps {
  readonly document: RichTextDocument;
  readonly className?: string | undefined;
  readonly surface?: "member" | "guest" | undefined;
  readonly participantsById?:
    ReadonlyMap<string, RichMentionParticipantInfo> | undefined;
}

export function RichTextView({
  document,
  className,
  surface,
  participantsById,
}: RichTextViewProps): React.JSX.Element {
  const context =
    surface !== undefined || participantsById !== undefined
      ? { surface, participantsById }
      : undefined;
  return (
    <div
      data-rich-mode={document.mode}
      className={
        className !== undefined ? `space-y-2 ${className}` : "space-y-2"
      }
    >
      {renderRichBlocks(document.blocks, "rt", context)}
    </div>
  );
}
