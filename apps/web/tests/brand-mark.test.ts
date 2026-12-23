import { describe, expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { NECH_MARK_PATH, NECH_MARK_SIZE } from "@nech/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodePngPixels } from "../../../tests/png-pixels";
import AppleIcon from "../src/app/apple-icon";
import { BrandMark } from "../src/components/brand-mark";
import { renderShareImage } from "../src/lib/share-image";

const WEB_ROOT = resolve(import.meta.dir, "..");
const COBALT = "#2a4bf0ff";
const WHITE = "#ffffffff";

interface MarkBox {
  readonly left: number;
  readonly top: number;
  readonly size: number;
}

async function readMarkColors(response: Response, box: MarkBox) {
  const image = decodePngPixels(new Uint8Array(await response.arrayBuffer()));
  const scale = box.size / NECH_MARK_SIZE;
  const colorAt = (x: number, y: number) =>
    image.colorAt(
      Math.round(box.left + x * scale),
      Math.round(box.top + y * scale),
    );
  return {
    imageCorner: image.colorAt(0, 0),
    leftStem: colorAt(6, 20),
    leftStemEdge: colorAt(4, 20),
    roundFoot: colorAt(6, 28),
    diagonal: colorAt(16, 16),
    rightStem: colorAt(26, 12),
    aboveDiagonal: colorAt(20, 10),
    belowDiagonal: colorAt(12, 22),
  };
}

describe("[control:brand-mark-website] each web surface draws the whole mark", () => {
  test("the wordmark draws the cord as an open stroke with round ends", () => {
    const html = renderToStaticMarkup(createElement(BrandMark));
    const [, openingTag = ""] = /<svg ([^>]*)>/.exec(html) ?? [];
    expect(
      Object.fromEntries(
        [...openingTag.matchAll(/([\w-]+)="([^"]*)"/g)].map(
          ([, name, value]) => [name, value],
        ),
      ),
    ).toMatchObject({
      viewBox: "0 0 32 32",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "5.4",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    expect(html).toContain(`<path d="${NECH_MARK_PATH}"`);
  });

  test.each([
    ["home screen icon", AppleIcon, { left: 25, top: 25, size: 130 }],
    [
      "share image",
      () => renderShareImage("home"),
      { left: 64, top: 56, size: 54 },
    ],
  ] as const)(
    "the %s shows the white cord on Cobalt",
    async (_name, render, box) => {
      const workingDirectory = spyOn(process, "cwd").mockReturnValue(WEB_ROOT);
      try {
        expect(await readMarkColors(await render(), box)).toEqual({
          imageCorner: COBALT,
          leftStem: WHITE,
          leftStemEdge: WHITE,
          roundFoot: WHITE,
          diagonal: WHITE,
          rightStem: WHITE,
          aboveDiagonal: COBALT,
          belowDiagonal: COBALT,
        });
      } finally {
        workingDirectory.mockRestore();
      }
    },
  );
});
