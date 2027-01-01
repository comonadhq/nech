import { describe, expect, test } from "bun:test";
import {
  fitSides,
  jpegNameOf,
  jpegReasonOf,
  toShownPicture,
} from "../src/lib/shown-picture";

const fileOf = (name: string, type: string) => ({
  name,
  file: new File(["x"], name, { type }),
});

describe("A picture that Nech cannot show", () => {
  test("[control:chat-files-jpeg-which] a photo in the format of an iPhone and a photo above the limit need a JPEG, and each other file stays", () => {
    const reason = (name: string, type: string, size = 1) =>
      jpegReasonOf({
        name,
        file: new File([new Uint8Array(size)], name, { type }),
      });
    expect(reason("IMG_1.HEIC", "image/heic")).toBe("format");
    expect(reason("IMG_1.HEIC", "")).toBe("format");
    expect(reason("window.avif", "image/avif")).toBe("format");
    for (const type of ["jpeg", "png", "webp", "bmp"]) {
      expect(reason(`picture.${type}`, `image/${type}`, 4_000_000)).toBeNull();
      expect(reason(`picture.${type}`, `image/${type}`, 4_000_001)).toBe(
        "size",
      );
    }
    expect(reason("IMG_2.HEIC", "image/heic", 5_000_000)).toBe("size");
    expect(reason("order.tif", "image/tiff", 5_000_000)).toBeNull();
    expect(reason("photo.nef", "image/x-nikon-nef")).toBeNull();
    expect(reason("photo.jxl", "image/jxl")).toBeNull();
    expect(reason("run.gif", "image/gif", 5_000_000)).toBeNull();
    expect(reason("plan.svg", "image/svg+xml", 5_000_000)).toBeNull();
    expect(reason("scan.tiff", "image/tiff", 60_000_001)).toBeNull();
    expect(reason("offer.pdf", "application/pdf", 5_000_000)).toBeNull();
    expect(reason("notes", "")).toBeNull();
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
