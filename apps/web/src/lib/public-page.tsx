import { NECH_WEBSITE_URL, shareOpenGraph } from "@nech/contracts";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { JsonLd } from "../components/json-ld";
import { SiteShell } from "../components/site-header";

const INLINE = /\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*/g;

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
  return ids[text];
}

export function MarkdownBody({
  source,
  headingIds = {},
}: {
  readonly source: string;
  readonly headingIds?: Readonly<Record<string, string>>;
}) {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let block = 0;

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
    const key = `b${block}`;
    block += 1;
    if (line.startsWith("# ")) {
      blocks.push(<h1 key={key}>{line.slice(2)}</h1>);
      i += 1;
      continue;
    }
    if (line.startsWith("## ")) {
      const text = line.slice(3);
      blocks.push(
        <h2 key={key} id={headingId(text, headingIds)}>
          {text}
        </h2>,
      );
      i += 1;
      continue;
    }
    if (line.startsWith("### ")) {
      const text = line.slice(4);
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(text);
      blocks.push(
        <h3 key={key} id={headingId(link?.[1] ?? text, headingIds)}>
          {link ? <a href={link[2]}>{link[1]}</a> : text}
        </h3>,
      );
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
      blocks.push(
        <blockquote key={key} className="docs-note mb-8">
          {paragraphs.map((paragraph, paragraphIndex) => (
            <p key={`${key}-q${paragraphIndex}`}>
              {renderInline(paragraph, `${key}-q${paragraphIndex}`)}
            </p>
          ))}
        </blockquote>,
      );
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
      blocks.push(
        <div key={key} className="docs-table-wrap">
          <table className="docs-table">
            {header ? (
              <thead>
                <tr>
                  {header.map((cell, cellIndex) => (
                    <th key={`${key}-h${cellIndex}`}>
                      {renderInline(cell, `${key}-h${cellIndex}`)}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {body.map((row, rowIndex) => (
                <tr key={`${key}-r${rowIndex}`}>
                  {row.map((cell, cellIndex) => (
                    <td key={`${key}-r${rowIndex}-c${cellIndex}`}>
                      {renderInline(cell, `${key}-r${rowIndex}-c${cellIndex}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*- /.test(line)) {
      const items = takeWhile((entry) => /^\s*- /.test(entry)).map((entry) =>
        entry.replace(/^\s*- /, ""),
      );
      blocks.push(
        <ul key={key} className="docs-list list-disc">
          {items.map((item, itemIndex) => (
            <li key={`${key}-i${itemIndex}`}>
              {renderInline(item, `${key}-i${itemIndex}`)}
            </li>
          ))}
        </ul>,
      );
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
    blocks.push(<p key={key}>{renderInline(paragraph, key)}</p>);
  }

  return <>{blocks}</>;
}

export function PublicArticle({
  jsonLd,
  source,
  headingIds,
}: {
  readonly jsonLd: unknown;
  readonly source: string;
  readonly headingIds?: Readonly<Record<string, string>>;
}) {
  return (
    <SiteShell>
      <article className="public-article">
        {headingIds ? (
          <MarkdownBody source={source} headingIds={headingIds} />
        ) : (
          <MarkdownBody source={source} />
        )}
      </article>
      <JsonLd data={jsonLd} />
    </SiteShell>
  );
}
