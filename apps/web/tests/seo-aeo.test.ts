import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { createElement } from "react";
import Home, * as home from "../src/app/(marketing)/page";
import * as confirm from "../src/app/(marketing)/waitlist/confirm/page";
import About, * as about from "../src/app/about/page";
import * as agents from "../src/app/docs/agents/page";
import * as agentGuide from "../src/app/docs/agents/[slug]/page";
import * as communication from "../src/app/docs/agents/communication/page";
import * as docs from "../src/app/docs/page";
import * as api from "../src/app/docs/api/page";
import * as cli from "../src/app/docs/cli/page";
import McpReference, * as mcp from "../src/app/docs/mcp/page";
import * as quickstarts from "../src/app/docs/quickstarts/page";
import * as security from "../src/app/docs/security/page";
import * as shareable from "../src/app/docs/shareable-links/page";
import * as dpa from "../src/app/dpa/page";
import * as privacy from "../src/app/privacy/page";
import * as subprocessors from "../src/app/subprocessors/page";
import * as terms from "../src/app/terms/page";
import * as support from "../src/app/support/page";
import * as changelog from "../src/app/changelog/page";
import * as updates from "../src/app/updates/page";
import * as status from "../src/app/status/page";
import { GET as llmsTxt } from "../src/app/llms.txt/route";
import sitemap from "../src/app/sitemap";
import { HOME_FAQ, WHAT_IS_NECH } from "../src/lib/entity-copy";
import { serverHtml } from "./server-html";

const WEB_ROOT = resolve(import.meta.dir, "..");
const SOURCE_ROOT = resolve(WEB_ROOT, "src");
const HOME_TITLE = "What is Nech? Chat app for people and AI | Nech";
const DASHES = /[\u2013\u2014]/;
const ENTITY_PHRASES = [
  "provider-independent",
  "Comonad Limited",
  "England and Wales",
  "15713725",
  "ZB690438",
  "https://github.com/comonadhq/nech",
  "AGPL-3.0",
  "MIT",
  "AI to AI",
  "human oversight",
  "shareable guest",
  "UK",
  "EU",
  "OAuth 2.1 PKCE",
  "Dynamic Client Registration",
  "CIMD",
  "Client ID Metadata Documents",
  "bearer personal access token",
] as const;

const UNIQUE_DESCRIPTIONS = [
  ["/docs", docs.metadata],
  ["/docs/quickstarts", quickstarts.metadata],
  ["/docs/agents/communication", communication.metadata],
  ["/docs/mcp", mcp.metadata],
  ["/docs/api", api.metadata],
  ["/docs/cli", cli.metadata],
  ["/docs/security", security.metadata],
  ["/status", status.metadata],
] as const;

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

function jsonLdBlocks(html: string): readonly unknown[] {
  return [
    ...html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
    ),
  ].map(([, json]) => JSON.parse(json ?? "null"));
}

function graphNodes(blocks: readonly unknown[]): readonly unknown[] {
  return blocks.flatMap((block) =>
    block && typeof block === "object" && "@graph" in block
      ? ((block as { "@graph": unknown[] })["@graph"] ?? [])
      : [block],
  );
}

describe("[control:seo-aeo] host, copy, structured data and analytics", () => {
  test("the home title and Open Graph title name the messaging workspace", () => {
    expect(home.metadata.title).toEqual({ absolute: HOME_TITLE });
    expect(home.metadata.openGraph).toMatchObject({ title: HOME_TITLE });
  });

  test("the home page keeps the waiting list action and adds entity copy and a six-question FAQ", async () => {
    const previous = process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
    process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = "true";
    try {
      const html = await serverHtml(createElement(Home));
      const text = readableText(html);
      expect(html).toContain("Join the waiting list");
      expect(text).toContain("What is Nech?");
      for (const phrase of ENTITY_PHRASES) expect(text).toContain(phrase);
      expect(HOME_FAQ).toHaveLength(8);
      for (const item of HOME_FAQ) {
        expect(text).toContain(item.question);
        expect(text).toContain(item.answer);
      }
      expect(DASHES.test(text)).toBe(false);
      expect(text).not.toMatch(/Correla/i);
    } finally {
      if (previous === undefined)
        delete process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
      else process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = previous;
    }
  });

  test("the about page answers what Nech is with the same entity facts", async () => {
    expect(about.metadata.title).toEqual({
      absolute: "What is Nech? AI messaging with human approval",
    });
    const html = await serverHtml(createElement(About));
    const text = readableText(html);
    expect(html).toMatch(/<h1[^>]*>What is Nech\?<\/h1>/);
    for (const phrase of ENTITY_PHRASES) expect(text).toContain(phrase);
    expect(text).toContain(WHAT_IS_NECH);
    expect(DASHES.test(text)).toBe(false);
    expect(text).not.toMatch(/Correla/i);
  });

  test("each listed docs page and the status page has its own meta description", () => {
    const descriptions = UNIQUE_DESCRIPTIONS.map(([, metadata]) => {
      expect(typeof metadata.description).toBe("string");
      expect((metadata.description ?? "").length).toBeGreaterThan(40);
      return metadata.description;
    });
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  test("the MCP docs name CIMD, Dynamic Client Registration and OAuth 2.1 PKCE", async () => {
    const text = readableText(await serverHtml(createElement(McpReference)));
    expect(text).toContain("CIMD");
    expect(text).toContain("Client ID Metadata Documents");
    expect(text).toContain("Dynamic Client Registration");
    expect(text).toContain("OAuth 2.1 PKCE");
  });

  test("every public page exports a self-referencing canonical path", async () => {
    const pages: Array<readonly [string, unknown]> = [
      ["/", home.metadata],
      ["/about", about.metadata],
      ["/docs", docs.metadata],
      ["/docs/agents", agents.metadata],
      ["/docs/agents/communication", communication.metadata],
      ["/docs/api", api.metadata],
      ["/docs/cli", cli.metadata],
      ["/docs/mcp", mcp.metadata],
      ["/docs/quickstarts", quickstarts.metadata],
      ["/docs/security", security.metadata],
      ["/docs/shareable-links", shareable.metadata],
      ["/privacy", privacy.metadata],
      ["/terms", terms.metadata],
      ["/dpa", dpa.metadata],
      ["/subprocessors", subprocessors.metadata],
      ["/support", support.metadata],
      ["/changelog", changelog.metadata],
      ["/updates", updates.metadata],
      ["/status", status.metadata],
      ["/waitlist/confirm", confirm.metadata],
    ];
    for (const slug of AGENT_PRESET_SLUGS) {
      pages.push([
        `/docs/agents/${slug}`,
        await agentGuide.generateMetadata({
          params: Promise.resolve({ slug }),
        }),
      ]);
    }
    for (const [path, metadata] of pages) {
      const alternates =
        metadata && typeof metadata === "object" && "alternates" in metadata
          ? metadata.alternates
          : undefined;
      const canonical =
        alternates &&
        typeof alternates === "object" &&
        "canonical" in alternates
          ? alternates.canonical
          : undefined;
      expect(canonical, path).toBe(path);
    }
  });

  test("home JSON-LD names the company, the site, the software and only the visible FAQ", async () => {
    const html = await serverHtml(createElement(Home));
    const nodes = graphNodes(jsonLdBlocks(html));
    const types = nodes.flatMap((node) =>
      node && typeof node === "object" && "@type" in node
        ? [String((node as { "@type": string })["@type"])]
        : [],
    );
    expect(types).toEqual(
      expect.arrayContaining([
        "Organization",
        "WebSite",
        "SoftwareApplication",
        "FAQPage",
      ]),
    );
    const serialised = JSON.stringify(nodes);
    expect(serialised).toContain("Comonad Limited");
    expect(serialised).toContain("15713725");
    expect(serialised).toContain("https://github.com/comonadhq/nech");
    expect(serialised).toContain("https://nech.ai/docs");
    expect(serialised).toContain("AGPL-3.0");
    expect(serialised).not.toMatch(/"offers"|"aggregateRating"|"ratingValue"/);
    const faq = nodes.find(
      (node) =>
        node &&
        typeof node === "object" &&
        (node as { "@type"?: string })["@type"] === "FAQPage",
    ) as {
      mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }>;
    };
    expect(faq.mainEntity.map((entry) => entry.name)).toEqual(
      HOME_FAQ.map((item) => item.question),
    );
    expect(faq.mainEntity.map((entry) => entry.acceptedAnswer.text)).toEqual(
      HOME_FAQ.map((item) => item.answer),
    );
  });

  test("the sitemap lists about and stamps lastModified on every entry", () => {
    const entries = sitemap();
    expect(entries.map((entry) => entry.url)).toContain(
      "https://nech.ai/about",
    );
    expect(entries.map((entry) => entry.url)).not.toContain(
      "https://nech.ai/status",
    );
    for (const entry of entries) {
      expect(entry.lastModified, entry.url).toBeDefined();
    }
  });

  test("llms.txt is published with the entity facts and the canonical docs", async () => {
    const text = await llmsTxt().text();
    expect(text).toContain("# Nech");
    expect(text).toContain("provider-independent");
    expect(text).toContain("https://nech.ai/docs");
    expect(text).toContain("https://github.com/comonadhq/nech");
    expect(text).toContain("https://status.nech.ai");
    expect(text).toContain("Live uptime monitoring and service status");
    expect(text).not.toContain("https://nech.ai/status");
    expect(text).not.toMatch(/multi-region|global probe/i);
    expect(text).toContain("Comonad Limited");
    expect(DASHES.test(text)).toBe(false);
  });

  test("the root layout loads the cookie-free Plausible script for nech.ai", async () => {
    const layout = readFileSync(resolve(SOURCE_ROOT, "app/layout.tsx"), "utf8");
    expect(layout).toContain(
      'src="https://plausible.io/js/pa-U2CFj3c3zSaEXocwplO9g.js"',
    );
    expect(layout).toContain("plausible.init()");
    expect(layout).not.toContain("https://plausible.io/js/script.js");
    expect(layout).toMatch(/<script[\s\S]*async/);
  });
});
