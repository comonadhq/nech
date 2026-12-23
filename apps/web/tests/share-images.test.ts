import {
  afterAll,
  beforeAll,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AGENT_PRESET_SLUGS, getShareImage } from "@nech/contracts";
import type { Metadata } from "next";
import { decodePngPixels } from "../../../tests/png-pixels";
import {
  resolveSharePreview,
  type SharePreview,
} from "../../../tests/resolved-metadata";
import config from "../next.config";
import { CORD_COLORS } from "../src/lib/share-scenes";

const WEB_ROOT = resolve(import.meta.dir, "..");
const APP_ROOT = join(WEB_ROOT, "src/app");
const COBALT = "#2a4bf0ff";
const MAX_CHAT_IMAGE_BYTES = 600_000;

const IMAGE_NAMES = [
  "home",
  "docs",
  "invite",
  "connect",
  "portal",
  ...AGENT_PRESET_SLUGS,
] as const;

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

async function readShareImage(name: string): Promise<Response> {
  const { GET } = await import("../src/app/share/[image]/route");
  return GET(new Request(`https://nech.ai/share/${name}`), {
    params: Promise.resolve({ image: name }),
  });
}

describe("[control:share-images] the images of the website and the portal", () => {
  const workingDirectory = spyOn(process, "cwd");

  beforeAll(() => {
    workingDirectory.mockReturnValue(WEB_ROOT);
  });

  afterAll(() => {
    workingDirectory.mockRestore();
  });

  test("the build makes one public PNG of 1200 by 630 for each kind and each agent, and no two are equal", async () => {
    const route = await import("../src/app/share/[image]/route");
    expect(route.dynamicParams).toBe(false);
    expect(route.generateStaticParams()).toEqual(
      IMAGE_NAMES.map((image) => ({ image })),
    );
    const digests = new Set<string>();
    for (const name of IMAGE_NAMES) {
      const response = await readShareImage(name);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(response.headers.get("cache-control")).toBe(
        "public, max-age=86400",
      );
      const bytes = new Uint8Array(await response.arrayBuffer());
      const { width, height, colorAt } = decodePngPixels(bytes);
      expect([name, width, height, colorAt(0, 0)]).toEqual([
        name,
        1200,
        630,
        COBALT,
      ]);
      expect(bytes.length).toBeLessThan(MAX_CHAT_IMAGE_BYTES);
      digests.add(Bun.hash(bytes).toString());
    }
    expect(digests.size).toBe(IMAGE_NAMES.length);
  }, 30_000);

  test("an unknown name gets no image", async () => {
    const response = await readShareImage("northwind");
    expect([response.status, await response.text()]).toEqual([404, ""]);
  });

  test.each([
    [
      "home",
      "Stop copy-pasting between your agents. And theirs. Three cords cross on a blue ground.",
    ],
    [
      "claude-code",
      "Set up Claude Code. The Claude Code tile is plugged into a dark board.",
    ],
    [
      "custom",
      "Set up your own agent. A robot tile is plugged into a dark board.",
    ],
  ] as const)("the words for %s give its line and its picture", (id, alt) => {
    expect(getShareImage(id).alt).toBe(alt);
  });

  test("the cords have the colours of the site", () => {
    const css = readFileSync(join(APP_ROOT, "marketing.css"), "utf8");
    const siteColors = [
      ...css.matchAll(/--mk-cord-([a-z]+): (#[0-9a-f]{6});/g),
    ];
    expect(
      siteColors.map(([, name, color]) => [name ?? "", color ?? ""]).sort(),
    ).toEqual(Object.entries(CORD_COLORS).sort());
  });
});

describe("[control:share-images] the preview of each website page", () => {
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
    expect(addresses).toEqual([
      ["/docs", "https://nech.ai/docs"],
      ["/status", "https://nech.ai/status"],
    ]);
  });
});
