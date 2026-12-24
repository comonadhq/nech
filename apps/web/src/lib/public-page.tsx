import { NECH_WEBSITE_URL, shareOpenGraph } from "@nech/contracts";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ManualSection } from "../components/docs/manual-section";
import { JsonLd } from "../components/json-ld";
import { SiteShell } from "../components/site-header";

const INLINE = /\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*/g;
const META_LINE = /^(By |Published:|Last updated:|Last checked:|Topic:)/;
const CHANGELOG_ENTRY = /^\*\*(.+)\*\* \(\[#(\d+)\]\(([^)]+)\)\)$/;

export function publicMetadata({
  title,
  description,
  path,
}: {
  readonly title: string;
  readonly description: string;
  readonly path: string;
}): Metadata {
  const fullTitle = title.includes("Nech") ? title : `${title} | Nech`;
  return {
    title: { absolute: fullTitle },
    description,
    alternates: { canonical: path },
    openGraph: {
      ...shareOpenGraph("home"),
      title: fullTitle,
      description,
      url: path,
    },
  };
}

export function pageJsonLd({
  type,
  path,
  title,
  description,
  datePublished,
  crumbs,
}: {
  readonly type: "WebPage" | "Article";
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly datePublished?: string;
  readonly crumbs: ReadonlyArray<readonly [name: string, path: string]>;
}) {
  const url = new URL(path, NECH_WEBSITE_URL).href;
  const page =
    type === "Article"
      ? {
          "@type": "Article",
          "@id": `${url}#article`,
          headline: title,
          description,
          datePublished,
          author: {
            "@type": "Organization",
            name: "Nech team",
            url: `${NECH_WEBSITE_URL}/about`,
          },
          publisher: { "@id": `${NECH_WEBSITE_URL}/#organization` },
          mainEntityOfPage: url,
        }
      : {
          "@type": "WebPage",
          "@id": `${url}#webpage`,
          name: title,
          description,
          url,
          isPartOf: { "@id": `${NECH_WEBSITE_URL}/#website` },
          publisher: { "@id": `${NECH_WEBSITE_URL}/#organization` },
        };
  return {
    "@context": "https://schema.org",
    "@graph": [
      page,
      {
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map(([name, crumbPath], index) => ({
          "@type": "ListItem",
          position: index + 1,
          name,
          item: new URL(crumbPath, NECH_WEBSITE_URL).href,
        })),
      },
    ],
  };
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const key = `${keyPrefix}-${index}`;
    if (match[1] !== undefined && match[2] !== undefined) {
      nodes.push(
        <a key={key} href={match[2]}>
          {match[1]}
        </a>,
      );
    } else if (match[3] !== undefined) {
      nodes.push(<code key={key}>{match[3]}</code>);
    } else if (match[4] !== undefined) {
      nodes.push(<strong key={key}>{match[4]}</strong>);
    }
    last = start + match[0].length;
    index += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function headingId(text: string, ids: Readonly<Record<string, string>>) {
  return ids[text] ?? slugifyHeading(text);
}

function isMetaLine(text: string): boolean {
  return META_LINE.test(text);
}

function withMiddots(text: string): string {
  return text.replaceAll(" | ", " · ");
}

function isLinkRow(text: string): boolean {
  return (
    text.includes(" | ") &&
    /\[[^\]]+\]\([^)]+\)/.test(text) &&
    !isMetaLine(text)
  );
}

function renderLinkRow(text: string, key: string): ReactNode {
  const parts = text.split(" | ").map((part) => part.trim());
  return (
    <p key={key} className="docs-link-row">
      {parts.map((part, index) => (
        <span key={`${key}-p${index}`}>
          {renderInline(part, `${key}-p${index}`)}
        </span>
      ))}
    </p>
  );
}

function localHref(href: string): string {
  return href.startsWith("https://nech.ai")
    ? href.slice("https://nech.ai".length) || "/"
    : href;
}

function supportDocRows(item: string, key: string): ReactNode[] | null {
  const links = [...item.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)];
  if (links.length === 0) return null;
  const remainder = item
    .replace(/\[[^\]]+\]\([^)]+\)/g, "")
    .replace(/[,.]/g, "")
    .replace(/\b(the|and|for)\b/gi, "")
    .trim();
  if (links.length === 1) {
    const label = links[0]?.[1];
    const href = links[0]?.[2];
    if (!label || !href) return null;
    const detail = item.replace(/^\[[^\]]+\]\([^)]+\)\s*/, "").trim();
    return [
      <li key={key} className="docs-row">
        <a className="docs-row-link" href={localHref(href)}>
          {label}
        </a>
        {detail ? (
          <div className="docs-row-detail">
            <p>{renderInline(detail, `${key}-d`)}</p>
          </div>
        ) : null}
      </li>,
    ];
  }
  if (remainder !== "") return null;
  return links.flatMap((link, index) => {
    const label = link[1];
    const href = link[2];
    if (!label || !href) return [];
    return [
      <li key={`${key}-${index}`} className="docs-row">
        <a className="docs-row-link" href={localHref(href)}>
          {label}
        </a>
      </li>,
    ];
  });
}

type Block =
  | { readonly kind: "h1"; readonly text: string }
  | { readonly kind: "h2"; readonly text: string; readonly id: string }
  | { readonly kind: "h3"; readonly text: string; readonly id?: string }
  | { readonly kind: "note"; readonly paragraphs: readonly string[] }
  | {
      readonly kind: "table";
      readonly header: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  | { readonly kind: "list"; readonly items: readonly string[] }
  | { readonly kind: "p"; readonly text: string };

function parseMarkdown(
  source: string,
  headingIds: Readonly<Record<string, string>>,
): Block[] {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  const takeWhile = (predicate: (line: string) => boolean) => {
    const collected: string[] = [];
    while (i < lines.length && predicate(lines[i] ?? "")) {
      collected.push(lines[i] ?? "");
      i += 1;
    }
    return collected;
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    if (line.startsWith("# ")) {
      blocks.push({ kind: "h1", text: line.slice(2) });
      i += 1;
      continue;
    }
    if (line.startsWith("## ")) {
      const text = line.slice(3);
      blocks.push({ kind: "h2", text, id: headingId(text, headingIds) });
      i += 1;
      continue;
    }
    if (line.startsWith("### ")) {
      const text = line.slice(4);
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(text);
      blocks.push({
        kind: "h3",
        text: link?.[1] ?? text,
        id: headingId(link?.[1] ?? text, headingIds),
      });
      i += 1;
      continue;
    }
    if (line.startsWith(">")) {
      const quoted = takeWhile((entry) => entry.startsWith(">")).map((entry) =>
        entry.replace(/^>\s?/, ""),
      );
      const paragraphs = quoted
        .join("\n")
        .split(/\n{2,}/)
        .map((part) => part.replaceAll("\n", " ").trim())
        .filter(Boolean);
      blocks.push({ kind: "note", paragraphs });
      continue;
    }
    if (line.startsWith("|")) {
      const rows = takeWhile((entry) => entry.startsWith("|")).filter(
        (entry) => !/^\|\s*-+/.test(entry),
      );
      const cells = rows.map((entry) =>
        entry
          .slice(1, entry.endsWith("|") ? -1 : undefined)
          .split("|")
          .map((cell) => cell.trim()),
      );
      const [header, ...body] = cells;
      blocks.push({
        kind: "table",
        header: header ?? [],
        rows: body,
      });
      continue;
    }
    if (/^\s*- /.test(line)) {
      const items = takeWhile((entry) => /^\s*- /.test(entry)).map((entry) =>
        entry.replace(/^\s*- /, ""),
      );
      blocks.push({ kind: "list", items });
      continue;
    }
    const paragraph = takeWhile(
      (entry) =>
        entry.trim() !== "" &&
        !entry.startsWith("#") &&
        !entry.startsWith(">") &&
        !entry.startsWith("|") &&
        !/^\s*- /.test(entry),
    )
      .join(" ")
      .trim();
    const changelog = CHANGELOG_ENTRY.exec(paragraph);
    if (changelog?.[1] && changelog[2] && changelog[3]) {
      blocks.push({
        kind: "h3",
        text: `${changelog[1]}\u00a0([#${changelog[2]}](${changelog[3]}))`,
      });
      continue;
    }
    blocks.push({ kind: "p", text: paragraph });
  }

  return blocks;
}

function renderH3(text: string, key: string, id?: string): ReactNode {
  const linked = /^(.+)\u00a0\(\[#(\d+)\]\(([^)]+)\)\)$/.exec(text);
  if (linked?.[1] && linked[2] && linked[3]) {
    return (
      <h3 key={key} id={id}>
        {linked[1]}
        {"\u00a0"}
        <a href={linked[3]}>(#{linked[2]})</a>
      </h3>
    );
  }
  const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(text);
  return (
    <h3 key={key} id={id}>
      {link ? <a href={link[2]}>{link[1]}</a> : text}
    </h3>
  );
}

function renderBlock(
  block: Block,
  key: string,
  options: {
    readonly lead: boolean;
    readonly supportDocs: boolean;
  },
): ReactNode {
  switch (block.kind) {
    case "h1":
      return <h1 key={key}>{block.text}</h1>;
    case "h2":
      return (
        <h2 key={key} id={block.id}>
          {block.text}
        </h2>
      );
    case "h3":
      return renderH3(block.text, key, block.id);
    case "note":
      return (
        <blockquote key={key} className="docs-note mb-8">
          {block.paragraphs.map((paragraph, paragraphIndex) => (
            <p key={`${key}-q${paragraphIndex}`}>
              {renderInline(paragraph, `${key}-q${paragraphIndex}`)}
            </p>
          ))}
        </blockquote>
      );
    case "table":
      return (
        <div key={key} className="docs-table-wrap">
          <table className="docs-table">
            {block.header.length > 0 ? (
              <thead>
                <tr>
                  {block.header.map((cell, cellIndex) => (
                    <th key={`${key}-h${cellIndex}`}>
                      {renderInline(cell, `${key}-h${cellIndex}`)}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={`${key}-r${rowIndex}`}>
                  {row.map((cell, cellIndex) => (
                    <td
                      key={`${key}-r${rowIndex}-c${cellIndex}`}
                      data-label={block.header[cellIndex] ?? ""}
                    >
                      {renderInline(cell, `${key}-r${rowIndex}-c${cellIndex}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "list": {
      const supportRows = options.supportDocs
        ? block.items.flatMap(
            (item, itemIndex) =>
              supportDocRows(item, `${key}-i${itemIndex}`) ?? [],
          )
        : [];
      if (
        options.supportDocs &&
        supportRows.length > 0 &&
        block.items.every(
          (item, itemIndex) =>
            supportDocRows(item, `${key}-i${itemIndex}`) !== null,
        )
      ) {
        return (
          <ul
            key={key}
            className="docs-directory docs-directory-plain public-doc-rows"
          >
            {supportRows}
          </ul>
        );
      }
      return (
        <ul key={key} className="docs-list list-disc">
          {block.items.map((item, itemIndex) => (
            <li key={`${key}-i${itemIndex}`}>
              {isLinkRow(item)
                ? renderLinkRow(item, `${key}-i${itemIndex}`)
                : renderInline(item, `${key}-i${itemIndex}`)}
            </li>
          ))}
        </ul>
      );
    }
    case "p": {
      const text = withMiddots(block.text);
      if (isMetaLine(block.text) || isMetaLine(text)) {
        return (
          <p key={key} className="docs-meta">
            {renderInline(text, key)}
          </p>
        );
      }
      if (isLinkRow(block.text)) return renderLinkRow(block.text, key);
      if (options.lead) {
        return (
          <p key={key} className="docs-lead">
            {renderInline(text, key)}
          </p>
        );
      }
      return <p key={key}>{renderInline(text, key)}</p>;
    }
    default:
      return block satisfies never;
  }
}

export function MarkdownBody({
  source,
  headingIds = {},
  layout = "article",
}: {
  readonly source: string;
  readonly headingIds?: Readonly<Record<string, string>>;
  readonly layout?: "article" | "manual";
}) {
  const blocks = parseMarkdown(source, headingIds);
  const nodes: ReactNode[] = [];
  let leadPending = true;
  let seenHeading = false;
  let sectionTitle: string | null = null;
  let sectionId: string | undefined;
  let sectionBlocks: Block[] = [];
  let blockIndex = 0;

  const flushSection = () => {
    if (sectionTitle === null) return;
    const title = sectionTitle;
    const id = sectionId;
    const children = sectionBlocks;
    const key = `s${blockIndex}`;
    blockIndex += 1;
    nodes.push(
      <ManualSection key={key} title={title} id={id ?? slugifyHeading(title)}>
        {children.map((child, childIndex) =>
          renderBlock(child, `${key}-c${childIndex}`, {
            lead: false,
            supportDocs: title === "Set up and troubleshoot",
          }),
        )}
      </ManualSection>,
    );
    sectionTitle = null;
    sectionId = undefined;
    sectionBlocks = [];
  };

  for (const block of blocks) {
    if (block.kind === "h1") {
      seenHeading = true;
      nodes.push(
        renderBlock(block, `b${blockIndex}`, {
          lead: false,
          supportDocs: false,
        }),
      );
      blockIndex += 1;
      continue;
    }
    if (layout === "manual" && block.kind === "h2") {
      flushSection();
      sectionTitle = block.text;
      sectionId = block.id;
      continue;
    }
    if (layout === "manual" && sectionTitle !== null) {
      sectionBlocks.push(block);
      continue;
    }
    const meta = block.kind === "p" && isMetaLine(block.text);
    const lead =
      leadPending &&
      seenHeading &&
      block.kind === "p" &&
      !meta &&
      !isLinkRow(block.text);
    if (lead) leadPending = false;
    if (block.kind === "note") leadPending = false;
    nodes.push(
      renderBlock(block, `b${blockIndex}`, { lead, supportDocs: false }),
    );
    blockIndex += 1;
  }
  flushSection();
  return <>{nodes}</>;
}

export function PublicArticle({
  jsonLd,
  source,
  headingIds,
  layout = "article",
  backHref,
}: {
  readonly jsonLd: unknown;
  readonly source: string;
  readonly headingIds?: Readonly<Record<string, string>>;
  readonly layout?: "article" | "manual";
  readonly backHref?: string;
}) {
  return (
    <SiteShell>
      <article className="public-article">
        {backHref ? (
          <p className="public-back">
            <a href={backHref}>← Updates</a>
          </p>
        ) : null}
        <MarkdownBody
          source={source}
          headingIds={headingIds ?? {}}
          layout={layout}
        />
      </article>
      <JsonLd data={jsonLd} />
    </SiteShell>
  );
}
