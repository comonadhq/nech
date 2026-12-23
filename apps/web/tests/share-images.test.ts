import { beforeAll, describe, expect, mock, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import type { Metadata } from "next";
import {
  resolveSharePreview,
  type SharePreview,
} from "../../../tests/resolved-metadata";
import config from "../next.config";

const APP_ROOT = resolve(import.meta.dir, "../src/app");

interface PageCase {
  readonly file: string;
  readonly pathname: string;
  readonly slug: string | undefined;
}

const PAGE_CASES: readonly PageCase[] = [
  ...new Bun.Glob("**/{page,not-found}.tsx").scanSync(APP_ROOT),
]
  .sort()
  .flatMap((file): readonly PageCase[] => {
    const pathname = join("/", dirname(file).replace(/\([^/]+\)\/?/g, ""));
    return pathname.includes("[slug]")
      ? AGENT_PRESET_SLUGS.map((slug) => ({
          file,
          pathname: pathname.replace("[slug]", slug),
          slug,
        }))
      : [{ file, pathname, slug: undefined }];
  });

function expectedImage({ pathname, slug }: PageCase): string {
  if (slug !== undefined) return slug;
  return pathname.startsWith("/docs") ? "docs" : "home";
}

async function metadataOf(
  file: string,
  slug: string | undefined,
): Promise<Metadata> {
  const page = await import(join(APP_ROOT, file));
  return slug === undefined
    ? (page.metadata ?? {})
    : page.generateMetadata({ params: Promise.resolve({ slug }) });
}

async function previewOf({ file, pathname, slug }: PageCase) {
  const folders = dirname(file).split("/");
  const layouts = [
    "layout.tsx",
    ...folders.map((_, depth) =>
      join(...folders.slice(0, depth + 1), "layout.tsx"),
    ),
  ];
  const segments: Metadata[] = [];
  for (const layout of new Set(layouts))
    segments.push(
      existsSync(join(APP_ROOT, layout))
        ? await metadataOf(layout, undefined)
        : {},
    );
  if (file === "not-found.tsx") segments.push({});
  segments.push(await metadataOf(file, slug));
  return resolveSharePreview(segments, pathname);
}

describe("[control:share-images-website] the preview of each website page", () => {
  beforeAll(async () => {
    await mock.module("next/font/local", () => ({
      default: ({ variable }: { readonly variable: string }) => ({
        variable: `loads${variable}`,
      }),
    }));
  });

  test("the walk finds the home page, the docs, each guide and the missing page", () => {
    expect(PAGE_CASES.map(({ pathname }) => pathname)).toEqual(
      expect.arrayContaining([
        "/",
        "/docs",
        "/docs/mcp",
        "/docs/agents/claude-code",
        "/privacy",
        "/status",
        "/waitlist/confirm",
      ]),
    );
  });

  test.each(
    PAGE_CASES.map((page) => [page.file, page.pathname, page] as const),
  )(
    "%s at %s names its image, its size and its text",
    async (file, pathname, page) => {
      const preview = await previewOf(page);
      const image = {
        url: `https://nech.ai/share/${expectedImage(page)}`,
        width: 1200,
        height: 630,
        type: "image/png",
        alt: expect.stringMatching(/^[A-Z].+\. [A-Z].+\.$/),
      };
      expect(preview).toEqual({
        title: expect.stringMatching(/Nech/),
        description: expect.stringMatching(/\S/),
        siteName: "Nech",
        type: "website",
        url:
          file === "not-found.tsx"
            ? undefined
            : new URL(pathname, "https://nech.ai").href.replace(/\/$/, ""),
        images: [image],
        card: "summary_large_image",
        cardImages: [image],
      });
    },
  );

  test("a page at the root of another host names its own address", async () => {
    const rewrites = await config.rewrites?.();
    const rules = Array.isArray(rewrites) ? rewrites : rewrites?.beforeFiles;
    const addresses: (readonly [string, SharePreview["url"]])[] = [];
    for (const { source, destination } of rules ?? []) {
      const { url } = await previewOf({
        file: join(destination.slice(1), "page.tsx"),
        pathname: source,
        slug: undefined,
      });
      addresses.push([destination, url]);
    }
    expect(addresses).toEqual([["/status", "https://nech.ai/status"]]);
    const redirects = await config.redirects?.();
    expect(redirects).toEqual(
      expect.arrayContaining([
        {
          source: "/",
          has: [{ type: "host", value: "docs.nech.ai" }],
          destination: "https://nech.ai/docs",
          statusCode: 301,
        },
      ]),
    );
  });
});
