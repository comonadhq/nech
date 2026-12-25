import { describe, expect, test } from "bun:test";
import {
  fitSides,
  jpegNameOf,
  needsJpeg,
  toShownPicture,
} from "../src/lib/shown-picture";

const fileOf = (name: string, type: string) => ({
  name,
  file: new File(["x"], name, { type }),
});

describe("A picture that Nech cannot show", () => {
  test("[control:chat-files-jpeg-which] a photo in the format of an iPhone needs a JPEG, and each other file stays", () => {
    const needs = (name: string, type: string) => needsJpeg(fileOf(name, type));
    expect(needs("IMG_1.HEIC", "image/heic")).toBe(true);
    expect(needs("IMG_1.HEIC", "")).toBe(true);
    expect(needs("window.avif", "image/avif")).toBe(true);
    for (const type of ["jpeg", "png", "webp", "gif", "bmp", "svg+xml"])
      expect(needs(`picture.${type}`, `image/${type}`)).toBe(false);
    expect(needs("offer.pdf", "application/pdf")).toBe(false);
    expect(needs("notes", "")).toBe(false);
  });

  test("[control:chat-files-jpeg-sides] the longest side has 3,000 points at most, and a small picture keeps its size", () => {
    expect(fitSides(8064, 6048)).toEqual({ width: 3000, height: 2250 });
    expect(fitSides(300, 9000)).toEqual({ width: 100, height: 3000 });
    expect(fitSides(40, 30)).toEqual({ width: 40, height: 30 });
    expect(fitSides(20_000, 2)).toEqual({ width: 3000, height: 1 });
  });

  test("[control:chat-files-jpeg-name] the JPEG has the name of the photo, and a browser that cannot open the photo sends it as it is", async () => {
    expect(jpegNameOf("IMG.4182.HEIC")).toBe("IMG.4182.jpg");
    const photo = fileOf("IMG_1.HEIC", "image/heic");
    const jpeg = await toShownPicture(
      photo,
      async () => new Blob(["jpeg"], { type: "image/jpeg" }),
    );
    expect([jpeg.name, jpeg.file.name, jpeg.file.type]).toEqual([
      "IMG_1.jpg",
      "IMG_1.jpg",
      "image/jpeg",
    ]);
    expect(await toShownPicture(photo, async () => null)).toBe(photo);
    expect(
      await toShownPicture(
        photo,
        async () => new Blob(["png"], { type: "image/png" }),
      ),
    ).toBe(photo);
  });
});
