import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ImageResponse } from "next/og";
import { createElement } from "react";
import {
  NECH_BRAND_NAME,
  NECH_FAVICON_PATH,
  NECH_ICON_PNG_PATH,
  NECH_ICON_SVG_PATH,
  NECH_MARK_CORD_COLOR,
  NECH_MARK_PATH,
  NECH_MARK_SIZE,
  NECH_MARK_SVG,
  NECH_MARK_TILE_COLOR,
} from "../packages/contracts/src/brand-mark";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PUBLIC_DIRS = ["apps/app/public", "apps/web/public"] as const;
const INLINE_ICON_SOURCE = "packages/contracts/src/mcp-identity-icon.ts";

const TILE_SIZE = 128;
const TILE_CORNER_RADIUS = 28;
const CORD_SIZE = 102;
const FAVICON_SIZES = [16, 32] as const;

const ICO_HEADER_BYTES = 6;
const ICO_ENTRY_BYTES = 16;

interface BrandIconFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

interface IconFrame {
  readonly size: number;
  readonly png: Uint8Array;
}

function renderIconSvg(): string {
  const inset = (TILE_SIZE - CORD_SIZE) / 2;
  const scale = CORD_SIZE / NECH_MARK_SIZE;
  const { fill, strokeWidth, strokeLinecap, strokeLinejoin } = NECH_MARK_SVG;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}" width="${TILE_SIZE}" height="${TILE_SIZE}" role="img" aria-label="${NECH_BRAND_NAME}">
  <rect width="${TILE_SIZE}" height="${TILE_SIZE}" rx="${TILE_CORNER_RADIUS}" fill="${NECH_MARK_TILE_COLOR}"/>
  <path transform="translate(${inset} ${inset}) scale(${scale})" d="${NECH_MARK_PATH}" fill="${fill}" stroke="${NECH_MARK_CORD_COLOR}" stroke-width="${strokeWidth}" stroke-linecap="${strokeLinecap}" stroke-linejoin="${strokeLinejoin}"/>
</svg>
`;
}

async function renderPng(svg: string, size: number): Promise<Uint8Array> {
  const image = createElement("img", {
    src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
    width: size,
    height: size,
  });
  const response = new ImageResponse(image, { width: size, height: size });
  return new Uint8Array(await response.arrayBuffer());
}

function encodeIco(frames: readonly IconFrame[]): Uint8Array {
  const directory = Buffer.alloc(
    ICO_HEADER_BYTES + ICO_ENTRY_BYTES * frames.length,
  );
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let imageOffset = directory.length;
  for (const [index, { size, png }] of frames.entries()) {
    const entry = ICO_HEADER_BYTES + ICO_ENTRY_BYTES * index;
    directory.writeUInt8(size, entry);
    directory.writeUInt8(size, entry + 1);
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.byteLength, entry + 8);
    directory.writeUInt32LE(imageOffset, entry + 12);
    imageOffset += png.byteLength;
  }
  return Buffer.concat([directory, ...frames.map(({ png }) => png)]);
}

function renderInlineIconSource(png: Uint8Array): string {
  return `export const NECH_INLINE_ICON_DATA_URI =
  "data:image/png;base64,${Buffer.from(png).toString("base64")}";
`;
}

export async function renderBrandIconFiles(): Promise<
  readonly BrandIconFile[]
> {
  const svg = renderIconSvg();
  const png = await renderPng(svg, TILE_SIZE);
  const favicon = encodeIco(
    await Promise.all(
      FAVICON_SIZES.map(async (size) => ({
        size,
        png: await renderPng(svg, size),
      })),
    ),
  );
  return [
    ...PUBLIC_DIRS.flatMap((directory) => [
      { path: `${directory}${NECH_ICON_SVG_PATH}`, bytes: Buffer.from(svg) },
      { path: `${directory}${NECH_ICON_PNG_PATH}`, bytes: png },
      { path: `${directory}${NECH_FAVICON_PATH}`, bytes: favicon },
    ]),
    {
      path: INLINE_ICON_SOURCE,
      bytes: Buffer.from(renderInlineIconSource(png)),
    },
  ];
}

export async function findStaleBrandIcons(
  root: string = REPO_ROOT,
): Promise<readonly string[]> {
  const files = await renderBrandIconFiles();
  return files
    .filter(({ path, bytes }) => {
      const target = resolve(root, path);
      return !existsSync(target) || !readFileSync(target).equals(bytes);
    })
    .map(({ path }) => path);
}

export async function writeBrandIcons(root: string = REPO_ROOT): Promise<void> {
  for (const { path, bytes } of await renderBrandIconFiles()) {
    await Bun.write(resolve(root, path), bytes);
  }
}

if (import.meta.main) {
  if (Bun.argv.includes("--check")) {
    const stale = await findStaleBrandIcons();
    if (stale.length > 0) {
      console.error(
        `FAIL brand: ${stale.join(", ")} differ from the mark; run bun run brand:generate`,
      );
      process.exit(1);
    }
    console.log("PASS brand: each icon file equals the generated mark.");
  } else {
    await writeBrandIcons();
    console.log("Updated the Nech icon files from packages/contracts.");
  }
}
