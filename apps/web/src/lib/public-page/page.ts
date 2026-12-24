import {
  NECH_BRAND_NAME,
  NECH_WEBSITE_URL,
  SHARE_IMAGE_SIZE,
  SHARE_IMAGE_TYPE,
  shareOpenGraph,
} from "@nech/contracts";
import type { Metadata } from "next";
import { PAGE_DATES } from "../../content/page-dates.generated";
import type { IsoDate, PublicDocument } from "../../content/public-document";
import type { PublicPath } from "../../content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../../content/registry";
import { NOTES_AUTHOR } from "../../content/updates";
import { FEED } from "../links";
import { pageDate } from "./dates";
import { pageEntries } from "./page-entry";
import { markdownPath } from "./page-markdown";
import { pageShareImage } from "./page-share";

export interface PublicPage {
  readonly path: PublicPath;
  readonly document: PublicDocument;
  readonly updated: IsoDate;
}

export interface Crumb {
  readonly name: string;
  readonly href: string;
}

export function publicPage(path: PublicPath): PublicPage {
  const row = PAGE_DATES[path];
  if (row === undefined)
    throw new Error(`No date for ${path}. Run bun run docs:generate`);
  return { path, document: publicDocument(path), updated: row.updated };
}

export function crumbsOf(path: PublicPath): readonly Crumb[] {
  const parents = PUBLIC_PATHS.filter(
    (known) => known === "/" || path.startsWith(`${known}/`),
  );
  return [...new Set([...parents, path])].map((href) => ({
    name: publicDocument(href).label,
    href,
  }));
}

export function noteAfter(path: PublicPath) {
  const notes = pageEntries(
    PUBLIC_PATHS.filter((known) => publicDocument(known).family === "post"),
  );
  const place = notes.findIndex((note) => note.path === path);
  const next = notes[(place + 1) % notes.length];
  return (
    next && {
      href: next.path,
      title: next.document.title,
      detail: next.summary,
    }
  );
}

const atMidnight = (date: IsoDate) => `${date}T00:00:00Z`;

const AUTHOR_ADDRESS = `${NECH_WEBSITE_URL}${NOTES_AUTHOR.path}`;

function sharePreview({ path, document, updated }: PublicPage) {
  if (document.family === "home") return shareOpenGraph("home");
  const preview = {
    siteName: NECH_BRAND_NAME,
    images: [
      {
        ...pageShareImage({ path, document }),
        ...SHARE_IMAGE_SIZE,
        type: SHARE_IMAGE_TYPE,
      },
    ],
  };
  return document.family === "post"
    ? {
        ...preview,
        type: "article" as const,
        publishedTime: atMidnight(document.published),
        modifiedTime: atMidnight(updated),
        authors: [AUTHOR_ADDRESS],
      }
    : { ...preview, type: "website" as const };
}

export function pageMetadata(path: PublicPath): Metadata {
  const page = publicPage(path);
  const { metaTitle, description } = page.document;
  return {
    title: { absolute: metaTitle },
    description,
    alternates: {
      canonical: path,
      types: {
        "text/markdown": markdownPath(path),
        ...(path === "/updates" || path === "/changelog"
          ? { [FEED.type]: [{ url: FEED.path, title: FEED.title }] }
          : {}),
      },
    },
    openGraph: {
      ...sharePreview(page),
      title: metaTitle,
      description,
      url: path,
    },
  };
}

function schemaTypeOf(document: PublicDocument) {
  switch (document.family) {
    case "about":
      return "AboutPage";
    case "support":
      return "ContactPage";
    case "hub":
      return "CollectionPage";
    case "post":
      return "BlogPosting";
    case "docs":
    case "guide":
    case "reference":
      return "TechArticle";
    case "home":
    case "legal":
    case "changelog":
    case "comparison":
      return "WebPage";
    default:
      return document satisfies never;
  }
}

export function pageJsonLd({ path, document, updated }: PublicPage) {
  const url = `${NECH_WEBSITE_URL}${path}`;
  const modified =
    document.family === "post" ? updated : pageDate(document, updated).date;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": schemaTypeOf(document),
        "@id": `${url}#page`,
        name: document.title,
        headline: document.title,
        description: document.description,
        url,
        dateModified: atMidnight(modified),
        ...(document.family === "post"
          ? {
              datePublished: atMidnight(document.published),
              author: {
                "@type": "Person",
                name: NOTES_AUTHOR.name,
                jobTitle: NOTES_AUTHOR.role,
                url: AUTHOR_ADDRESS,
              },
            }
          : {}),
        isPartOf: { "@id": `${NECH_WEBSITE_URL}/#website` },
        publisher: { "@id": `${NECH_WEBSITE_URL}/#organization` },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: crumbsOf(path).map(({ name, href }, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name,
          item: `${NECH_WEBSITE_URL}${href}`,
        })),
      },
    ],
  };
}
