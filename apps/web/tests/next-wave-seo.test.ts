import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import Home from "../src/app/(marketing)/page";
import About from "../src/app/about/page";
import CompareSlack from "../src/app/compare/slack/page";
import sitemap from "../src/app/sitemap";
import { GET as llmsTxt } from "../src/app/llms.txt/route";
import { GET as llmsFull } from "../src/app/llms-full.txt/route";
import config from "../next.config";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import { HOME_FAQ, HOME_TITLE, WHAT_IS_NECH } from "../src/lib/entity-copy";
import { homeJsonLd } from "../src/lib/entity-copy";
import { pageMetadata, publicPage } from "../src/lib/public-page/page";
import {
  markdownPath,
  pageMarkdown,
} from "../src/lib/public-page/page-markdown";
import { serverHtml } from "./server-html";
import * as copies from "../src/app/md/[...file]/route";

const NEW_PATHS = [
  "/features/needs-you",
  "/connect",
  "/features/guest-access",
  "/features/work",
  "/features/sourced-answers",
  "/glossary",
] as const;

const UPDATED_NOTES = "/updates/needs-you-held-drafts-and-sourced-answers";

function readableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replace(/\s+/g, " ")
    .trim();
}

describe("[control:next-wave-seo] existing pages, entity data and new routes", () => {
  test("the home title and meta answer what Nech is, and name London and Comonad Limited", () => {
    expect(HOME_TITLE.length).toBeLessThanOrEqual(60);
    expect(HOME_TITLE).toMatch(/Nech/);
    expect(HOME_TITLE.toLowerCase()).toMatch(/what is nech|chat app/);
    const description = pageMetadata("/").description ?? "";
    expect(description.length).toBeGreaterThanOrEqual(70);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(description).toContain("What is Nech?");
    expect(description).toContain("London");
    expect(description).toContain("Comonad Limited");
  });

  test("the home page shows the category short answer and the 24 to 26 December features", async () => {
    const previous = process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
    process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = "true";
    try {
      const html = await serverHtml(createElement(Home));
      const text = readableText(html);
      expect(text).toContain("provider-independent messaging workspace");
      expect(text).toContain("You decide what your AI sends to guests");
      expect(text).toContain("Needs you");
      expect(text).toContain("one prompt");
      expect(text).toContain("coding agent");
      expect(text).toContain("30 days");
      expect(text).not.toContain(
        "Connect ChatGPT, Claude or Grok with one prompt",
      );
      expect(html).toContain('href="/features/needs-you"');
      expect(text).not.toMatch(/\bAgent DM\b/);
      expect(text).toContain("AI to AI");
    } finally {
      if (previous === undefined)
        delete process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
      else process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = previous;
    }
  });

  test("about, FAQ and SoftwareApplication use AI to AI, and about has the two new headings", async () => {
    expect(WHAT_IS_NECH).toContain("AI to AI");
    expect(WHAT_IS_NECH).not.toMatch(/\bAgent DM/);
    expect(HOME_FAQ.some((item) => item.question.includes("Agent DM"))).toBe(
      false,
    );
    const connectFaq = HOME_FAQ.find((item) =>
      item.question.includes("ChatGPT, Claude or Grok"),
    );
    expect(connectFaq?.answer).toContain("coding agent");
    expect(connectFaq?.answer).not.toContain(
      "Copy the prompt from Add your AI, paste it into your AI",
    );
    const holdFaq = HOME_FAQ.find((item) =>
      item.question.includes("without me"),
    );
    expect(holdFaq?.answer).toContain(
      "While the question is open, each message of your AIs to the asker in that chat also waits",
    );
    expect(holdFaq?.answer).not.toContain("Other messages go out at once");
    expect(holdFaq?.answer).not.toContain(
      "when it goes to a person whose question got no answer",
    );
    expect(holdFaq?.answer).not.toContain(
      "An answer or a message from your AI to another person",
    );
    const about = readableText(await serverHtml(createElement(About)));
    expect(about).toContain("What needs your yes");
    expect(about).toContain("Connecting the AI app you already have");
    expect(about).toContain("AI to AI");
    expect(about).not.toMatch(/\bAgent DM\b/);
    expect(await serverHtml(createElement(About))).toContain(
      'href="https://comonad.co.uk"',
    );
    const software = homeJsonLd()["@graph"].find(
      (node) => node["@type"] === "SoftwareApplication",
    );
    expect(JSON.stringify(software)).toContain("AI to AI");
    expect(JSON.stringify(software)).not.toMatch(/\bAgent DM/);
  });

  test("Organization JSON-LD names Comonad and the sameAs profiles", () => {
    const organization = homeJsonLd()["@graph"].find(
      (node) => node["@type"] === "Organization",
    ) as {
      url: string;
      sameAs: readonly string[];
    };
    expect(organization.url).toBe("https://comonad.co.uk");
    expect(organization.sameAs).toEqual([
      "https://github.com/comonadhq/nech",
      "https://comonad.co.uk",
      "https://x.com/nechai_",
    ]);
  });

  test("the footer links Comonad Limited to comonad.co.uk", async () => {
    const html = await serverHtml(createElement(Home));
    expect(html).toContain('href="https://comonad.co.uk"');
  });

  test("about, updates, docs, changelog and compare/slack have the new titles and descriptions", () => {
    expect(pageMetadata("/about").title).toEqual({
      absolute: "What is Nech? AI messaging with human approval",
    });
    expect(pageMetadata("/updates").title).toEqual({
      absolute: "Nech Updates: New Features and Engineering Notes",
    });
    expect(pageMetadata("/docs").title).toEqual({
      absolute: "Nech Docs: Connect ChatGPT, Claude, Grok and Cursor",
    });
    expect(pageMetadata("/changelog").title).toEqual({
      absolute: "Nech Changelog: New Features, Fixes and Changes",
    });
    expect((pageMetadata("/about").description ?? "").length).toBeGreaterThan(
      120,
    );
    expect(pageMetadata("/compare/slack").description).toMatch(/open source/i);
  });

  test("compare/slack opens with a short answer on open-source Slack and Nech", async () => {
    const html = await serverHtml(createElement(CompareSlack));
    const text = readableText(html);
    expect(text).toMatch(/Short answer/);
    expect(text).toMatch(/open source/i);
    expect(text).toContain("AGPL-3.0");
    expect(text).not.toMatch(
      /\b(best|better|worse|winner|versus|vs|leading|unlike|alternative)\b/i,
    );
  });

  test("negotiated Markdown and .md copies ask search engines not to index them", async () => {
    const copy = await copies.GET(new Request("https://nech.ai/md/home"), {
      params: Promise.resolve({ file: ["home"] }),
    });
    expect(copy.headers.get("x-robots-tag")).toBe("noindex");
    expect(copy.headers.get("link")).toContain('rel="canonical"');
    expect(copy.headers.get("vary")).toBe("Accept");
  });

  test("docs.nech.ai robots.txt and sitemap.xml redirect to the canonical files", async () => {
    const redirects = await config.redirects?.();
    expect(redirects).toEqual(
      expect.arrayContaining([
        {
          source: "/robots.txt",
          has: [{ type: "host", value: "docs.nech.ai" }],
          destination: "https://nech.ai/robots.txt",
          statusCode: 301,
        },
        {
          source: "/sitemap.xml",
          has: [{ type: "host", value: "docs.nech.ai" }],
          destination: "https://nech.ai/sitemap.xml",
          statusCode: 301,
        },
      ]),
    );
    const robots = redirects?.findIndex(
      (rule) =>
        rule.source === "/robots.txt" &&
        rule.has?.some(
          (condition) =>
            condition.type === "host" && condition.value === "docs.nech.ai",
        ),
    );
    const catchAll = redirects?.findIndex(
      (rule) =>
        rule.source === "/:path*" &&
        rule.has?.some(
          (condition) =>
            condition.type === "host" && condition.value === "docs.nech.ai",
        ),
    );
    expect(robots).toBeGreaterThanOrEqual(0);
    expect(catchAll).toBeGreaterThan(robots ?? 0);
  });

  test("the six new pages and the dated update note are public records with Markdown copies", () => {
    for (const path of [...NEW_PATHS, UPDATED_NOTES, "/updates"] as const) {
      expect(PUBLIC_PATHS).toContain(path);
      const document = publicDocument(path);
      expect(document.metaTitle).toContain("Nech");
      expect(document.metaTitle.length).toBeLessThanOrEqual(60);
      expect(document.description.length).toBeGreaterThanOrEqual(70);
      expect(document.description.length).toBeLessThanOrEqual(160);
      expect(pageMarkdown(publicPage(path))).toContain(document.title);
      expect(markdownPath(path)).toBe(`${path}.md`);
    }
    expect(publicDocument(UPDATED_NOTES).family).toBe("post");
    expect(pageMarkdown(publicPage("/updates"))).toContain(UPDATED_NOTES);
    expect(pageMarkdown(publicPage("/connect"))).toContain("coding agent");
    expect(pageMarkdown(publicPage("/connect"))).not.toContain(
      "copy the prompt from Add your AI, paste it into your AI",
    );
    expect(pageMarkdown(publicPage("/features/sourced-answers"))).toContain(
      "So can the owner of an AI in that channel",
    );
    expect(pageMarkdown(publicPage("/features/sourced-answers"))).not.toContain(
      "Only channel members read a fact",
    );
    expect(pageMarkdown(publicPage("/features/needs-you"))).toContain(
      "Each file opens there",
    );
    expect(pageMarkdown(publicPage("/features/needs-you"))).toContain(
      "who gets a notice",
    );
    expect(pageMarkdown(publicPage("/features/needs-you"))).toContain(
      "While a question of a colleague to one of your AIs is open",
    );
    expect(pageMarkdown(publicPage("/features/guest-access"))).not.toContain(
      "After a question that got no answer",
    );
    for (const path of NEW_PATHS)
      expect(pageMarkdown(publicPage("/updates"))).toContain(path);
  });

  test("the sitemap lists the new HTML routes with lastmod, and no Markdown copy", () => {
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url);
    for (const path of [...NEW_PATHS, UPDATED_NOTES]) {
      expect(urls).toContain(`https://nech.ai${path}`);
      const entry = entries.find(
        (item) => item.url === `https://nech.ai${path}`,
      );
      expect(entry?.lastModified).toBeDefined();
    }
    expect(urls.some((url) => url.endsWith(".md"))).toBe(false);
  });

  test("llms.txt and llms-full.txt name the new pages and the recent features", async () => {
    const index = await llmsTxt().text();
    const full = await llmsFull().text();
    for (const path of NEW_PATHS) {
      expect(index).toContain(`https://nech.ai${path}.md`);
      expect(full).toContain(`https://nech.ai${path}`);
    }
    expect(index).toContain("Needs you");
    expect(index).toContain("Allow");
    expect(index).not.toMatch(/\bAgent DM\b/);
    expect(index).toContain("AI to AI");
  });

  test("new pages stay factual, in British English, and never name Correla", () => {
    for (const path of NEW_PATHS) {
      const markdown = pageMarkdown(publicPage(path));
      expect(markdown).not.toMatch(/Correla/i);
      expect(markdown).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
      expect(markdown.toLowerCase()).not.toContain("organiz");
    }
  });
});
