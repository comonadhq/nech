import { Fragment, type ReactNode } from "react";
import { sourceId } from "../lib/public-page/ids";
import {
  plainText,
  type Line,
  type LinkTarget,
  type ProseBlock,
} from "../lib/public-page/read";

function hrefOf(target: LinkTarget): string {
  switch (target.kind) {
    case "web":
      return target.href;
    case "section":
      return `#${target.id}`;
    case "page":
      return target.section === null
        ? target.path
        : `${target.path}#${target.section}`;
    default:
      return target satisfies never;
  }
}

export function InlineText({ nodes }: { readonly nodes: Line }) {
  return nodes.map((node, index): ReactNode => {
    switch (node.kind) {
      case "text":
        return node.text;
      case "code":
        return <code key={index}>{node.text}</code>;
      case "strong":
        return (
          <strong key={index}>
            <InlineText nodes={node.children} />
          </strong>
        );
      case "emphasis":
        return (
          <em key={index}>
            <InlineText nodes={node.children} />
          </em>
        );
      case "strikethrough":
        return (
          <del key={index}>
            <InlineText nodes={node.children} />
          </del>
        );
      case "link":
        return (
          <a key={index} href={hrefOf(node.target)}>
            <InlineText nodes={node.children} />
          </a>
        );
      case "citation":
        return (
          <Fragment key={index}>
            {nodes[index - 1]?.kind === "citation" ? " " : null}
            <a href={`#${sourceId(node.mark)}`}>[{node.mark}]</a>
          </Fragment>
        );
      default:
        return node satisfies never;
    }
  });
}

function ListItem({ blocks }: { readonly blocks: readonly ProseBlock[] }) {
  const hasOneText =
    blocks.filter(({ kind }) => kind === "paragraph").length === 1;
  return blocks.map((block, index) =>
    hasOneText && block.kind === "paragraph" ? (
      <InlineText key={index} nodes={block.children} />
    ) : (
      <RichProse key={index} blocks={[block]} />
    ),
  );
}

function Table({
  table: { header, rows },
}: {
  readonly table: Extract<ProseBlock, { readonly kind: "table" }>;
}) {
  return (
    <div className="docs-table-wrap">
      <table className="docs-table">
        <thead>
          <tr>
            {header.map((cell, column) =>
              cell.length === 0 ? (
                <td key={column} />
              ) : (
                <th key={column} scope="col">
                  <InlineText nodes={cell} />
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, column) =>
                column === 0 ? (
                  <th key={column} scope="row">
                    <InlineText nodes={cell} />
                  </th>
                ) : (
                  <td key={column} data-label={plainText(header[column] ?? [])}>
                    <InlineText nodes={cell} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RichProse({
  blocks,
}: {
  readonly blocks: readonly ProseBlock[];
}) {
  return blocks.map((block, index): ReactNode => {
    switch (block.kind) {
      case "paragraph":
        return (
          <p key={index}>
            <InlineText nodes={block.children} />
          </p>
        );
      case "subheading":
        return (
          <h3 key={index} id={block.id}>
            <InlineText nodes={block.heading} />
          </h3>
        );
      case "quote":
        return (
          <blockquote key={index} className="docs-note">
            <RichProse blocks={block.blocks} />
          </blockquote>
        );
      case "list": {
        const items = block.items.map((item, itemIndex) => (
          <li key={itemIndex}>
            <ListItem blocks={item} />
          </li>
        ));
        return block.start === null ? (
          <ul key={index} className="docs-list list-disc">
            {items}
          </ul>
        ) : (
          <ol
            key={index}
            start={block.start}
            className="docs-list list-decimal"
          >
            {items}
          </ol>
        );
      }
      case "table":
        return <Table key={index} table={block} />;
      default:
        return block satisfies never;
    }
  });
}
