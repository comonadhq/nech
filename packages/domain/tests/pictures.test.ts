import { describe, expect, test } from "bun:test";
import { sharedFileState } from "../src/artefacts";
import {
  fitPicture,
  PICTURE_FORMS,
  pictureTag,
  kindOfPicture,
  readPictureShape,
} from "../src/pictures";

const latin1 = (value: string) => Buffer.from(value, "latin1");
const draw = (width: number, height: number) => {
  const bmp = Buffer.alloc(54 + Math.ceil((width * 3) / 4) * 4 * height, 0x40);
  bmp.write("BM", 0, "latin1");
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(0, 6);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.fill(0, 30, 54);
  return new Uint8Array(bmp);
};
const turnedPhoto = (rotation: number, width: number, height: number) =>
  new Uint8Array(
    Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 34]),
      latin1("Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0"),
      Buffer.from([rotation, 0, 0, 0, 0, 0, 0]),
      Buffer.from([0xff, 0xc0, 0, 17, 8]),
      Buffer.from([height >> 8, height & 255, width >> 8, width & 255, 3]),
      Buffer.alloc(9),
    ]),
  );

describe("[control:files-picture-shape] The shape of a picture", () => {
  test("Nech reads the same shape as the program that draws the picture", async () => {
    const source = draw(301, 97);
    const picture = () => new Bun.Image(source);
    for (const [type, bytes] of [
      ["image/bmp", source],
      ["image/png", await picture().png().bytes()],
      ["image/jpeg", await picture().jpeg().bytes()],
      ["image/webp", await picture().webp({ quality: 70 }).bytes()],
      ["image/webp", await picture().webp({ lossless: true }).bytes()],
    ] as const) {
      expect(readPictureShape(bytes, type)).toEqual({ width: 301, height: 97 });
    }
    const gif = latin1("GIF89a\x2d\x01\x61\0");
    expect(readPictureShape(gif, "image/gif")).toEqual({
      width: 301,
      height: 97,
    });
  });

  test("a photo that lies on its side has the shape that a person sees", () => {
    expect(readPictureShape(turnedPhoto(1, 400, 300), "image/jpeg")).toEqual({
      width: 400,
      height: 300,
    });
    for (const rotation of [5, 6, 7, 8]) {
      expect(
        readPictureShape(turnedPhoto(rotation, 400, 300), "image/jpeg"),
      ).toEqual({ width: 300, height: 400 });
    }
  });

  test("a picture with too many points or no shape has no shape", () => {
    const bomb = Buffer.alloc(24);
    bomb.writeUInt32BE(20_000, 16);
    bomb.writeUInt32BE(20_000, 20);
    expect(readPictureShape(bomb, "image/png")).toBeNull();
    expect(readPictureShape(Buffer.alloc(24), "image/png")).toBeNull();
    expect(readPictureShape(latin1("\xff\xd8\xff"), "image/jpeg")).toBeNull();
    expect(readPictureShape(latin1("%PDF-1.7"), "application/pdf")).toBeNull();
  });

  test("each cut of a picture gives a shape or none, and never an error", async () => {
    const jpeg = await new Bun.Image(draw(64, 48)).jpeg().bytes();
    const webp = await new Bun.Image(draw(64, 48)).webp().bytes();
    for (let length = 0; length < 700; length += 1) {
      readPictureShape(jpeg.subarray(0, length), "image/jpeg");
      readPictureShape(webp.subarray(0, length), "image/webp");
    }
  });

  test("a large picture gets smaller, and a small one stays", () => {
    expect(fitPicture({ width: 4032, height: 3024 }, 1024)).toEqual({
      width: 1024,
      height: 768,
    });
    expect(fitPicture({ width: 40_000, height: 10 }, 1024)).toEqual({
      width: 1024,
      height: 1,
    });
    expect(fitPicture({ width: 320, height: 200 }, 1024)).toEqual({
      width: 320,
      height: 200,
    });
  });

  test("a JPEG with loose bytes between its parts has its shape, as in a browser", () => {
    const loose = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0, 0]),
      Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 80, 0, 100, 1, 1, 0x11, 0]),
    ]);
    expect(readPictureShape(loose, "image/jpeg")).toEqual({
      width: 100,
      height: 80,
    });
  });

  test("an animated WebP is no picture, because Nech cannot open it", () => {
    const webp = Buffer.alloc(30);
    webp.write("RIFF\x16\0\0\0WEBPVP8X\x0a\0\0\0", 0, "latin1");
    expect(readPictureShape(webp, "image/webp")).toEqual({
      width: 1,
      height: 1,
    });
    webp.writeUInt8(0x02, 20);
    expect(readPictureShape(webp, "image/webp")).toBeNull();
  });

  test("the name of a small picture changes with the file and with the size", () => {
    const file = "a".repeat(64);
    expect(
      Object.values(PICTURE_FORMS).map((form) => pictureTag(file, form)),
    ).toEqual([
      `${file}-1024`,
      `${file}-2048`,
      `${file}-1024-110000`,
      `${file}-2048-110000`,
    ]);
  });
});

test("[control:files-live-state] one word says what a reader can do with a file", () => {
  const state = (
    scanStatus:
      "pending" | "scanning" | "clean" | "quarantined" | "scan_failed",
    scanVerdict: string | null = null,
    revoked = false,
  ) => sharedFileState({ scanStatus, scanVerdict, revoked });
  expect(state("pending")).toBe("checking");
  expect(state("scanning")).toBe("checking");
  expect(state("clean", "clean")).toBe("ready");
  expect(state("scan_failed")).toBe("check_failed");
  expect(state("quarantined", "MIME_SPOOFING_DETECTED:a!=b")).toBe(
    "wrong_type",
  );
  expect(state("quarantined", "MALWARE_EXECUTABLE_PE")).toBe("program");
  expect(state("quarantined", "MALWARE_REMOTE:Win.Test")).toBe("virus");
  expect(state("clean", "clean", true)).toBe("revoked");
});

test("a JPEG that comes in more than one scan needs the memory of a progressive one", () => {
  const jpeg = (frame: number, colours: number, coloursOfTheScan: number) =>
    Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, frame, 0, 8 + 3 * colours]),
      Buffer.from([8, 0, 100, 0, 100, colours]),
      Buffer.alloc(3 * colours, 1),
      Buffer.from([0xff, 0xc4, 0, 3, 0]),
      Buffer.from([0xff, 0xda, 0, 6 + 2 * coloursOfTheScan, coloursOfTheScan]),
      Buffer.alloc(2 * coloursOfTheScan + 3),
    ]);
  const kindOf = (bytes: Buffer) => kindOfPicture("image/jpeg", bytes);
  expect(kindOf(jpeg(0xc0, 3, 3))).toBe("photo");
  expect(kindOf(jpeg(0xc0, 1, 1))).toBe("photo");
  expect(kindOf(jpeg(0xc0, 3, 1))).toBe("progressive");
  expect(kindOf(jpeg(0xc2, 3, 3))).toBe("progressive");
  expect(kindOf(jpeg(0xc0, 3, 3).subarray(0, 25))).toBe("progressive");
  expect(kindOfPicture("image/png")).toBe("drawing");
});
