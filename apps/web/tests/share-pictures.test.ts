import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  AGENT_PRESET_SLUGS,
  getShareImage,
  resolveHarnessIconId,
} from "@nech/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodePngPixels, type PngPixels } from "../../../tests/png-pixels";
import {
  GET,
  dynamicParams,
  generateStaticParams,
} from "../src/app/share/[image]/route";
import { AGENT_CORDS } from "../src/components/docs/agent-tile";
import { ShareImagePicture } from "../src/lib/share-image";
import { CORD_COLORS, TILE_COLORS } from "../src/lib/cord-colors";

const WEB_ROOT = resolve(import.meta.dir, "..");
const COBALT = "#2a4bf0ff";
const WHITE = "#ffffffff";
const INK = "#1d1311ff";
const BRASS_PIN = "#d9b05cff";
const SOCKET_RING = "#e0b764ff";
const SOCKET_HOLE = "#0c0605ff";
const MAX_CHAT_IMAGE_BYTES = 600_000;
const MIN_LOGO_PIXELS = 1_000;
const EDGE_BAND = 12;

const IMAGE_NAMES = [
  "home",
  "docs",
  "invite",
  "connect",
  "portal",
  ...AGENT_PRESET_SLUGS,
] as const;

const CORD_NAMES = new Map(
  Object.entries(CORD_COLORS).map(([name, color]) => [`${color}ff`, name]),
);

interface Picture {
  readonly response: Response;
  readonly bytes: Uint8Array;
  readonly pixels: PngPixels;
  readonly markup: string;
}

function namesIn(colors: readonly string[]): readonly string[] {
  return [...new Set(colors.flatMap((color) => CORD_NAMES.get(color) ?? []))];
}

function cordsAlongEdge(
  length: number,
  colorAt: (step: number, depth: number) => string,
): readonly string[] {
  const cords: string[] = [];
  let current: string | undefined;
  for (let step = 0; step < length; step += 1) {
    const colors = Array.from({ length: EDGE_BAND }, (_, depth) =>
      colorAt(step, depth),
    );
    const [name] = namesIn(colors);
    if (name === undefined) {
      if (colors.every((color) => color === COBALT)) current = undefined;
    } else if (name !== current) {
      cords.push(name);
      current = name;
    }
  }
  return cords;
}

function colorsAround(
  { colorAt }: PngPixels,
  x: number,
  y: number,
  reach: number,
): readonly string[] {
  const width = reach * 2;
  return Array.from({ length: width * width }, (_, index) =>
    colorAt(x - reach + (index % width), y - reach + Math.floor(index / width)),
  );
}

function readShareImage(name: string): Promise<Response> {
  return GET(new Request(`https://nech.ai/share/${name}`), {
    params: Promise.resolve({ image: name }),
  });
}

describe("[control:share-images] the images of the website and the portal", () => {
  const workingDirectory = spyOn(process, "cwd");
  const pictures = new Map<string, Picture>();

  function pictureOf(name: string): Picture {
    const picture = pictures.get(name);
    if (!picture) throw new Error(`no picture of ${name}`);
    return picture;
  }

  beforeAll(async () => {
    workingDirectory.mockReturnValue(WEB_ROOT);
    for (const name of IMAGE_NAMES) {
      const response = await readShareImage(name);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const markup = renderToStaticMarkup(
        createElement(ShareImagePicture, { id: name }),
      );
      const pixels = decodePngPixels(bytes);
      pictures.set(name, { response, bytes, pixels, markup });
    }
  }, 30_000);

  afterAll(() => {
    workingDirectory.mockRestore();
  });

  test("the build makes one public PNG of 1200 by 630 for each kind and each agent, and no two are equal", () => {
    expect(dynamicParams).toBe(false);
    expect(generateStaticParams()).toEqual(
      IMAGE_NAMES.map((image) => ({ image })),
    );
    const digests = new Set<string>();
    for (const name of IMAGE_NAMES) {
      const { response, bytes, pixels } = pictureOf(name);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(response.headers.get("cache-control")).toBe(
        "public, max-age=86400",
      );
      expect([name, pixels.width, pixels.height, pixels.colorAt(0, 0)]).toEqual(
        [name, 1200, 630, COBALT],
      );
      expect(bytes.length).toBeLessThan(MAX_CHAT_IMAGE_BYTES);
      digests.add(Bun.hash(bytes).toString());
    }
    expect(digests.size).toBe(IMAGE_NAMES.length);
  });

  test("an unknown name gets no image", async () => {
    const response = await readShareImage("northwind");
    expect([response.status, await response.text()]).toEqual([404, ""]);
  });

  test.each(IMAGE_NAMES)("the image %s prints its own line", (name) => {
    const printed = [
      ...pictureOf(name).markup.matchAll(/<div>([^<]+)<\/div>/g),
    ].map(([, words]) => words);
    expect(printed).toEqual([...getShareImage(name).lines]);
  });

  test.each([
    [
      "home",
      {
        top: ["signal", "bone"],
        right: ["marigold", "signal"],
        bottom: ["marigold", "bone"],
      },
    ],
    [
      "docs",
      {
        top: ["jade", "bone", "signal", "marigold", "mist"],
        right: [],
        bottom: [],
      },
    ],
    [
      "invite",
      { top: ["jade", "signal", "marigold"], right: ["bone"], bottom: [] },
    ],
    [
      "connect",
      { top: ["marigold", "marigold"], right: [], bottom: ["bone", "bone"] },
    ],
    [
      "portal",
      {
        top: ["jade", "marigold", "bone", "signal", "mist"],
        right: ["mist", "signal", "bone", "marigold", "jade"],
        bottom: [],
      },
    ],
  ] as const)(
    "the cords of %s cross the edges in their order",
    (name, cords) => {
      const { colorAt, width, height } = pictureOf(name).pixels;
      expect({
        top: cordsAlongEdge(width, (x, depth) => colorAt(x, depth)),
        right: cordsAlongEdge(height, (y, depth) =>
          colorAt(width - 1 - depth, y),
        ),
        bottom: cordsAlongEdge(width, (x, depth) =>
          colorAt(x, height - 1 - depth),
        ),
      }).toEqual({
        top: [...cords.top],
        right: [...cords.right],
        bottom: [...cords.bottom],
      });
    },
  );

  test("each cord of the docs image ends in a brass pin", () => {
    const { colorAt } = pictureOf("docs").pixels;
    const pins = [
      [566, 200],
      [706, 310],
      [846, 250],
      [986, 500],
      [1126, 410],
    ] as const;
    expect(pins.map(([x, y]) => colorAt(x, y))).toEqual(
      pins.map(() => BRASS_PIN),
    );
  });

  test("the invitation image has three plugs in their sockets and one at the free socket", () => {
    const { colorAt } = pictureOf("invite").pixels;
    expect(
      [600, 770, 940, 1110].map((x) => [
        colorAt(x - 47, 270),
        colorAt(x, 270) === SOCKET_HOLE ? "free" : "in use",
      ]),
    ).toEqual([
      [SOCKET_RING, "in use"],
      [SOCKET_RING, "in use"],
      [SOCKET_RING, "free"],
      [SOCKET_RING, "in use"],
    ]);
    expect(colorAt(950, 350)).toBe(BRASS_PIN);
  });

  test("the yellow cord of the connect image passes over the white cord, then under it", () => {
    const { pixels } = pictureOf("connect");
    expect([
      namesIn(colorsAround(pixels, 930, 362, 8)),
      namesIn(colorsAround(pixels, 1030, 262, 8)),
    ]).toEqual([["marigold"], ["bone"]]);
  });

  test.each(AGENT_PRESET_SLUGS)(
    "the guide image of %s shows its logo on a tile in its cord colour, plugged into the board",
    (slug) => {
      const { markup, pixels } = pictureOf(slug);
      const cord = AGENT_CORDS[slug];
      const logoInk = ["marigold", "mist", "bone"].includes(cord) ? INK : WHITE;
      expect({
        logos: [...markup.matchAll(/data-harness-icon="([^"]+)"/g)].map(
          ([, id]) => id ?? null,
        ),
        tile: pixels.colorAt(848, 226),
        plug: pixels.colorAt(1050, 504),
        board: pixels.colorAt(780, 600),
        socket: pixels.colorAt(1023, 470),
      }).toEqual({
        logos: [resolveHarnessIconId(slug)],
        tile: `${TILE_COLORS[cord]}ff`,
        plug: `${CORD_COLORS[cord]}ff`,
        board: INK,
        socket: SOCKET_RING,
      });
      expect(
        colorsAround(pixels, 934, 226, 62).filter((color) => color === logoInk)
          .length,
      ).toBeGreaterThan(MIN_LOGO_PIXELS);
    },
  );

  test.each(IMAGE_NAMES.filter((name) => name !== "docs"))(
    "the corner with the Nech mark in %s equals the corner of the docs image",
    (name) => {
      const plain = colorsAround(pictureOf("docs").pixels, 120, 120, 120);
      const corner = colorsAround(pictureOf(name).pixels, 120, 120, 120);
      const changed = corner.filter((color, index) => color !== plain[index]);
      expect(changed.length).toBe(0);
    },
  );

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
    const css = readFileSync(join(WEB_ROOT, "src/app/marketing.css"), "utf8");
    const siteColors = [
      ...css.matchAll(/--mk-cord-([a-z]+): (#[0-9a-f]{6});/g),
    ];
    expect(
      siteColors.map(([, name, color]) => [name ?? "", color ?? ""]).sort(),
    ).toEqual(Object.entries(CORD_COLORS).sort());
  });
});
