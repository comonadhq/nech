import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import Home, { metadata as homeMetadata } from "../src/app/(marketing)/page";
import { PublicPageView } from "../src/components/public-page-view";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import { pageMetadata, publicPage } from "../src/lib/public-page/page";
import { pageEntries } from "../src/lib/public-page/page-entry";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";

const WEBSITE = "https://nech.ai";
const INNER_PATHS = PUBLIC_PATHS.filter((path) => path !== "/");
const NOTE = "/updates/remote-mcp-oauth-dcr-cimd";

function expectedType(path: PublicPath): string {
  if (path === "/about") return "AboutPage";
  if (path === "/support") return "ContactPage";
  if (path === "/updates" || path === "/compare") return "CollectionPage";
  if (path.startsWith("/updates/")) return "BlogPosting";
  return publicDocument(path).family === "docs" || path.startsWith("/docs")
    ? "TechArticle"
    : "WebPage";
}

function found(html: string, pattern: RegExp): string {
  const [, text] = pattern.exec(html) ?? [];
  if (text === undefined) throw new Error(`no ${pattern.source} on the page`);
  return text;
}

function structuredData(html: string): readonly object[] {
  return [
    ...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs),
  ].map(([, json = ""]) => JSON.parse(json));
}

function visibleCrumbs(html: string, path: PublicPath) {
  const trail = found(html, /<nav aria-label="Breadcrumb">(.*?)<\/nav>/s);
  return [...trail.matchAll(/<li>(.*?)<\/li>/gs)].map(([, crumb = ""]) => {
    const [, href = path] = /href="([^"]+)"/.exec(crumb) ?? [];
    return { name: pageText(crumb), item: new URL(href, WEBSITE).href };
  });
}

const viewHtml = (path: PublicPath) =>
  serverHtml(createElement(PublicPageView, publicPage(path)));

describe("[control:public-search-data] the data that a page gives to a search engine", () => {
  test.each(INNER_PATHS)(
    "%s has exactly the facts that the page shows, with absolute addresses",
    async (path) => {
      const html = await viewHtml(path);
      const title = pageText(found(html, /<h1[^>]*>(.*?)<\/h1>/s));
      const facts = found(html, /<ul class="page-facts">(.*?)<\/ul>/s);
      const shownDate = (label: string) => {
        const day = new RegExp(`${label}: <time datetime="([^"]+)"`, "i");
        return `${found(facts.replaceAll("<!-- -->", ""), day)}T00:00:00Z`;
      };
      const url = `${WEBSITE}${path}`;
      expect(structuredData(html)).toEqual([
        {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": expectedType(path),
              "@id": `${url}#page`,
              name: title,
              headline: title,
              description: pageMetadata(path).description,
              url,
              dateModified:
                path === "/changelog"
                  ? `${publicPage(path).updated}T00:00:00Z`
                  : shownDate(
                      facts.includes("Last updated")
                        ? "Last updated"
                        : "Published",
                    ),
              ...(path.startsWith("/updates/")
                ? {
                    datePublished: shownDate("Published"),
                    author: {
                      "@type": "Person",
                      name: pageText(
                        found(facts, /<a href="\/about">(.*?)<\/a>/),
                      ),
                      jobTitle: "Founder",
                      url: `${WEBSITE}/about`,
                    },
                  }
                : {}),
              isPartOf: { "@id": `${WEBSITE}/#website` },
              publisher: { "@id": `${WEBSITE}/#organization` },
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: visibleCrumbs(html, path).map(
                (crumb, index) => ({
                  "@type": "ListItem",
                  position: index + 1,
                  ...crumb,
                }),
              ),
            },
          ],
        },
      ]);
    },
    20_000,
  );

  test("the home page describes the company and the site one time, with the ids that each page names", async () => {
    const home = await serverHtml(createElement(Home));
    const described = home.matchAll(
      /"@type":"(Organization|WebSite)"(?:,"@id":"([^"]+)")?/g,
    );
    expect([...described].map(([, type, id]) => [type, id])).toEqual([
      ["Organization", `${WEBSITE}/#organization`],
      ["WebSite", `${WEBSITE}/#website`],
    ]);
  });
});

describe("[control:public-page-head] the head of a page", () => {
  test("each description has 70 to 160 characters", () => {
    const outside = PUBLIC_PATHS.flatMap((path) => {
      const { length = 0 } = pageMetadata(path).description ?? "";
      return length < 70 || length > 160 ? [[path, length]] : [];
    });
    expect(outside).toEqual([]);
  });

  test("a list shows the summary of a guide and not its longer description for a search engine", () => {
    const summary =
      "Connect OpenAI Codex CLI via remote Streamable HTTP MCP with OAuth.";
    expect(pageEntries(["/docs/agents/codex"])).toMatchObject([{ summary }]);
    expect(pageMetadata("/docs/agents/codex").description).toBe(
      "Connect the OpenAI Codex CLI to Nech over remote Streamable HTTP MCP, and sign in with OAuth.",
    );
  });

  test("a note is an article with its author and both dates, and another page is a part of the website", () => {
    expect(pageMetadata(NOTE).openGraph).toMatchObject({
      type: "article",
      publishedTime: "2026-12-23T00:00:00Z",
      modifiedTime: `${publicPage(NOTE).updated}T00:00:00Z`,
      authors: ["https://nech.ai/about"],
    });
    expect(pageMetadata("/compare/slack").openGraph).toMatchObject({
      type: "website",
    });
  });

  test("the home page keeps its preview and also names its Markdown copy", () => {
    const title = "What is Nech? Chat app for people and AI | Nech";
    const description =
      "What is Nech? A chat app where people and AI agents from different companies talk. What your AI writes to a guest waits for your yes. Comonad Limited, London.";
    expect(homeMetadata).toEqual({
      title: { absolute: title },
      description,
      alternates: {
        canonical: "/",
        types: { "text/markdown": "/index.md" },
      },
      openGraph: {
        type: "website",
        siteName: "Nech",
        title,
        description,
        url: "/",
        images: [
          {
            url: "https://nech.ai/share/home",
            alt: "Stop copy-pasting between your agents. And theirs. Three cords cross on a blue ground.",
            width: 1200,
            height: 630,
            type: "image/png",
          },
        ],
      },
    });
  });
});
