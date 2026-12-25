import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { AGENT_PRESET_SLUGS, resolveHarnessIconId } from "@nech/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodePngPixels, type PngPixels } from "../../../tests/png-pixels";
import {
  GET,
  dynamicParams,
  generateStaticParams,
} from "../src/app/share/pages/[...path]/route";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS } from "../src/content/registry";
import { CORD_COLORS } from "../src/lib/cord-colors";
import { INNER_PAGES, pageShareImage } from "../src/lib/public-page/page-share";
import { PageSharePicture } from "../src/lib/share-image";
import { pageText } from "./page-text";

const WEB_ROOT = resolve(import.meta.dir, "..");
const COBALT = "#2a4bf0ff";
const WHITE = "#ffffffff";
const MAX_CHAT_IMAGE_BYTES = 600_000;
const LOGO_ROW_BOTTOM = 130;
const GUIDE_BOARD_LEFT = 760;
const PIXEL_STEP = 2;

const CORD_NAMES = new Map(
  Object.entries(CORD_COLORS).map(([name, color]) => [`${color}ff`, name]),
);

interface Picture {
  readonly response: Response;
  readonly bytes: Uint8Array;
  readonly pixels: PngPixels;
}

function innerPage(path: PublicPath) {
  const document = INNER_PAGES.get(path);
  if (document === undefined) throw new Error(`${path} is no inner page`);
  return { path, document };
}

function readPicture(address: string): Promise<Response> {
  return GET(new Request(`https://nech.ai/share/pages/${address}`), {
    params: Promise.resolve({ path: address.split("/") }),
  });
}

function printedWords(path: PublicPath): string {
  const { document } = innerPage(path);
  return pageText(
    renderToStaticMarkup(createElement(PageSharePicture, { document })),
  );
}

function pixelsOf({ width, height, colorAt }: PngPixels, top = 0) {
  return Array.from(
    { length: Math.ceil((height - top) / PIXEL_STEP) },
    (_, row) =>
      Array.from({ length: width / PIXEL_STEP }, (__, column) => {
        const x = column * PIXEL_STEP;
        const y = top + row * PIXEL_STEP;
        return { x, y, color: colorAt(x, y) };
      }),
  ).flat();
}

function cordsIn(pixels: readonly { readonly color: string }[]) {
  return [
    ...new Set(pixels.flatMap(({ color }) => CORD_NAMES.get(color) ?? [])),
  ];
}

function pagesWithWidestTitles(): readonly PublicPath[] {
  const pages = [...INNER_PAGES];
  const longestWord = (title: string) =>
    Math.max(...title.split(" ").map(({ length }) => length));
  return [
    ...new Set(
      pages.flatMap(([, { family }]) => {
        const relatives = pages.filter(([, page]) => page.family === family);
        return [
          ({ title }: { readonly title: string }) => title.length,
          ({ title }: { readonly title: string }) => longestWord(title),
        ].flatMap((sizeOf) =>
          relatives
            .toSorted(([, one], [, other]) => sizeOf(other) - sizeOf(one))
            .slice(0, 1)
            .map(([path]) => path),
        );
      }),
    ),
  ];
}

const PAGE_TYPES = [
  ["/about", "nech / About What is Nech?", "marigold"],
  ["/support", "nech / Help Support and contact", "marigold"],
  ["/updates", "nech / Overview Nech updates", "marigold"],
  [
    "/updates/remote-mcp-oauth-dcr-cimd",
    "nech / Update Remote MCP server auth in Nech: OAuth 2.1 PKCE, Dynamic Client Registration and CIMD",
    "marigold",
  ],
  [
    "/compare/slack",
    "nech / Comparison Nech and Slack for AI agents: a factual comparison",
    "bone",
  ],
  ["/changelog", "nech / What is new Changelog", "jade"],
  ["/terms", "nech / Legal Terms of service", "bone"],
  ["/docs/security", "nech / Docs Security and data residency", "mist"],
  ["/docs/mcp", "nech / Docs MCP tools", "mist"],
  [
    "/docs/agents/claude-code",
    "nech / Guide Connect Claude Code to Nech",
    "signal",
  ],
] as const;
const WIDEST = pagesWithWidestTitles();

describe("[control:public-share-pictures] the share image of a page", () => {
  const workingDirectory = spyOn(process, "cwd");
  const pictures = new Map<PublicPath, Picture>();

  function pictureOf(path: PublicPath): Picture {
    const picture = pictures.get(path);
    if (!picture) throw new Error(`no picture of ${path}`);
    return picture;
  }

  beforeAll(async () => {
    workingDirectory.mockReturnValue(WEB_ROOT);
    for (const path of new Set([
      ...PAGE_TYPES.map(([type]) => type),
      ...WIDEST,
    ])) {
      const response = await readPicture(path.slice(1));
      const bytes = new Uint8Array(await response.arrayBuffer());
      pictures.set(path, { response, bytes, pixels: decodePngPixels(bytes) });
    }
  }, 60_000);

  afterAll(() => {
    workingDirectory.mockRestore();
  });

  test("the build makes one image for each page except the home page, and no other", async () => {
    expect(dynamicParams).toBe(false);
    expect(
      generateStaticParams().map(({ path }) => `/${path.join("/")}`),
    ).toEqual(PUBLIC_PATHS.filter((path) => path !== "/"));
    for (const address of ["", "northwind", "docs/agents/northwind"]) {
      const response = await readPicture(address);
      expect([address, response.status, await response.text()]).toEqual([
        address,
        404,
        "",
      ]);
    }
  });

  test.each(PAGE_TYPES)(
    "%s has a public PNG of 1200 by 630 with its type, its title and one cord",
    (path, words, cord) => {
      const { response, bytes, pixels } = pictureOf(path);
      expect({
        type: response.headers.get("content-type"),
        cache: response.headers.get("cache-control"),
        size: [pixels.width, pixels.height],
        ground: pixels.colorAt(0, 0),
        words: printedWords(path),
        cords: cordsIn(pixelsOf(pixels)),
      }).toEqual({
        type: "image/png",
        cache: "public, max-age=86400",
        size: [1200, 630],
        ground: COBALT,
        words,
        cords: [cord],
      });
      expect(bytes.length).toBeLessThan(MAX_CHAT_IMAGE_BYTES);
    },
  );

  test("each image prints the whole title of its page", () => {
    const missing = [...INNER_PAGES].flatMap(([path, { title }]) =>
      printedWords(path).endsWith(` ${title}`) ? [] : [path],
    );
    expect(missing).toEqual([]);
  });

  test.each(WIDEST)(
    "the title of %s stays inside the margins and clear of the cord",
    (path) => {
      const { family } = innerPage(path).document;
      const areaRight = family === "guide" ? GUIDE_BOARD_LEFT : 1200;
      const area = pixelsOf(pictureOf(path).pixels, LOGO_ROW_BOTTOM).filter(
        ({ x }) => x < areaRight,
      );
      const letters = area.filter(({ color }) => color === WHITE);
      const left = Math.min(...letters.map(({ x }) => x));
      const right = Math.max(...letters.map(({ x }) => x));
      const top = Math.min(...letters.map(({ y }) => y));
      const bottom = Math.max(...letters.map(({ y }) => y));
      expect({
        left: left >= 64,
        right: right <= areaRight - 64,
        top: top >= LOGO_ROW_BOTTOM + 100,
        bottom: bottom <= 630 - 48,
        cords: cordsIn(
          area.filter(
            ({ x, y }) => x >= left && x <= right && y >= top && y <= bottom,
          ),
        ),
      }).toEqual({
        left: true,
        right: true,
        top: true,
        bottom: true,
        cords: [],
      });
    },
  );

  test.each(AGENT_PRESET_SLUGS)(
    "the image of the %s guide shows the logo of that agent",
    (slug) => {
      const { document } = innerPage(`/docs/agents/${slug}`);
      const markup = renderToStaticMarkup(
        createElement(PageSharePicture, { document }),
      );
      expect(
        [...markup.matchAll(/data-harness-icon="([^"]+)"/g)].map(
          ([, id]) => id ?? null,
        ),
      ).toEqual([resolveHarnessIconId(slug)]);
    },
  );

  test("all pages of the reference print their title in one size", () => {
    const sizes = [...INNER_PAGES.values()].flatMap((document) =>
      document.family === "reference"
        ? [
            /max-width:1072px;font-size:(\d+)px/.exec(
              renderToStaticMarkup(
                createElement(PageSharePicture, { document }),
              ),
            )?.[1],
          ]
        : [],
    );
    expect(sizes.length).toBeGreaterThan(40);
    expect([...new Set(sizes)]).toEqual(["104"]);
  });

  test("a line of the title never ends inside the name of an agent", () => {
    const { document } = innerPage("/docs/agents/claude-code");
    expect(
      renderToStaticMarkup(createElement(PageSharePicture, { document })),
    ).toContain("Connect Claude\u00a0Code to Nech");
  });

  test.each([
    [
      "/compare/slack",
      "Comparison. Nech and Slack for AI agents: a factual comparison. A white cord joins two brass sockets.",
    ],
    [
      "/about",
      "About. What is Nech? A yellow cord comes from the side into a brass socket.",
    ],
    [
      "/docs/agents/claude",
      "Guide. Connect Claude to Nech. The Claude tile is plugged into a dark board.",
    ],
  ] as const)(
    "the words for %s give its type, title and picture",
    (path, alt) => {
      expect(pageShareImage(innerPage(path))).toEqual({
        url: `https://nech.ai/share/pages${path}`,
        alt,
      });
    },
  );
});
