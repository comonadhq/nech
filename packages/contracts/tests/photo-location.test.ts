import { expect, test } from "bun:test";
import { type PhotoLocation, photoLocation, photoLocationInFile } from "../src";
import { tiff } from "./fixtures/photo-location";

test("a plus byte in the directory offset of an ordinary TIFF does not make it BigTIFF", () => {
  const bytes = new Uint8Array(0x2b00 + 6);
  bytes.set([0x4d, 0x4d, 0, 42, 0, 0, 0x2b, 0]);
  expect(photoLocation(bytes)).toBe("none");
});

test("[control:photo-location-directories] both byte orders keep camera coordinates out of a second page", () => {
  for (const little of [true, false]) {
    const original = tiff(true, little);
    const bytes = new Uint8Array(original.length + 6);
    bytes.set(original);
    const view = new DataView(bytes.buffer);
    view.setUint32(4, original.length, little);
    view.setUint32(original.length + 2, 8, little);
    expect(photoLocation(bytes)).toBe("found");
    view.setUint32(original.length + 2, original.length, little);
    expect(photoLocation(bytes)).toBe("unreadable");
  }
});

test("a 100-page scan fits the read budget and the last page still gets checked", async () => {
  const directory = tiff(false).subarray(8, -1);
  const stride = 64 * 1024;
  const pages = 100;
  for (const hasLocation of [false, true]) {
    const bytes = Buffer.alloc(pages * stride);
    // Leave the last directory at its original offset so its GPS pointers stay valid.
    bytes.set(tiff(hasLocation));
    bytes.writeUInt32LE(stride, 4);
    for (let page = 1; page < pages; page++) {
      const start = page * stride;
      bytes.set(directory, start);
      const next = page === pages - 1 ? 8 : start + stride;
      bytes.writeUInt32LE(next, start + directory.length - 4);
    }
    const expected = hasLocation ? "found" : "none";
    expect(photoLocation(bytes)).toBe(expected);
    expect(await photoLocationInFile(new Blob([bytes]))).toBe(expected);
  }
});

const ascii = (value: string) => Buffer.from(value, "latin1");
function box(name: string, ...parts: Uint8Array[]) {
  const data = Buffer.concat([Buffer.alloc(4), ascii(name), ...parts]);
  data.writeUInt32BE(data.length);
  return data;
}
const cr3 = box("ftyp", ascii("crx \0\0\0\0crx "));
const jxl = box("JXL ", ascii("\r\n\x87\n"));
const noFix = ascii(
  "II*\0\x08\0\0\0\x01\0\0\0\x01\0\x04\0\0\0\x02\x03\0\0\0\0\0\0",
);
const preview = (photo: Uint8Array) => {
  const body = Buffer.concat([
    ascii("\xff\xd8\xff\xe1\0\0Exif\0\0"),
    photo,
    ascii("\xff\xd9"),
  ]);
  body.writeUInt16BE(photo.length + 8, 4);
  return body;
};

test("[control:photo-location-preview] the JPEG preview has its own Exif, even across a read boundary", () => {
  for (const prefix of [
    "FUJIFILMCCD-RAW ",
    "II\x1a\0\0\0HEAPCCDR",
    "MM\0\0\0\x1aHEAPCCDR",
    "\0MRM",
    "FOVb\0\0\x02\0",
    tiff(false),
  ]) {
    const start = typeof prefix === "string" ? ascii(prefix) : prefix;
    const bytes = Buffer.concat([
      start,
      Buffer.alloc(1048576 - 8 - start.length),
      preview(tiff(true, false)),
    ]);
    expect(photoLocation(bytes)).toBe("found");
    expect(photoLocation(bytes.subarray(0, -10))).toBe("unreadable");
  }
});

test("CR3 uses a GPS directory in CMT4. A camera with no fix writes just the GPS version", () => {
  const gps = Buffer.from(tiff(true));
  gps.writeUInt32LE(gps.readUInt32LE(126), 4);
  expect(photoLocation(Buffer.concat([cr3, box("CMT4", gps)]))).toBe("found");
  expect(photoLocation(Buffer.concat([cr3, box("CMT4", noFix)]))).toBe("none");
  expect(
    photoLocation(Buffer.concat([cr3, box("CMT4", gps.subarray(0, 10))])),
  ).toBe("unreadable");
});

test("JPEG XL uses its box offsets, rejects compressed metadata and leaves the codestream alone", () => {
  const skip = Buffer.alloc(4);
  skip.writeUInt32BE(11);
  expect(
    photoLocation(
      Buffer.concat([jxl, box("Exif", skip, Buffer.alloc(11), tiff(true))]),
    ),
  ).toBe("found");
  expect(
    photoLocation(
      Buffer.concat([jxl, box("Exif", skip), box("jxlc", tiff(true))]),
    ),
  ).toBe("unreadable");
  expect(photoLocation(Buffer.concat([jxl, box("brob", ascii("xml "))]))).toBe(
    "unreadable",
  );
  expect(photoLocation(ascii("\xff\x0a\xff\0"))).toBe("none");
  expect(
    photoLocation(Buffer.concat([jxl, box("jxlc", ascii("brobExif"))])),
  ).toBe("none");
});

const xmp = '<x:xmpmeta exif:GPSLongitude="0,10.2E"/>';
test("a JPEG XL Exif box can itself contain a preview or an XMP field", () => {
  for (const data of [preview(tiff(true)), ascii(xmp)]) {
    const exif = box("Exif", Buffer.alloc(4), tiff(false), data);
    expect(photoLocation(Buffer.concat([jxl, exif]))).toBe("found");
  }
});

test("an embedded TIFF ends where its enclosing raw file block ends", () => {
  for (const marker of ["\0TTW", "8BIM\x04\x22\0\0"]) {
    const size = Buffer.alloc(4);
    const content = Buffer.concat([
      ascii("\0MRM"),
      ascii(marker),
      size,
      tiff(true),
    ]);
    const lengthAt = 4 + marker.length;
    content.writeUInt32BE(tiff(true).length, lengthAt);
    expect(photoLocation(content)).toBe("found");
    content.writeUInt32BE(12, lengthAt);
    expect(photoLocation(content)).toBe("unreadable");
  }
});
test("the coordinates may be in XMP instead of Exif", () => {
  for (const value of [
    xmp,
    "<exif:GPSLatitude>0,0N</exif:GPSLatitude>",
    "<drone-dji:GpsLongitude>-1.04</drone-dji:GpsLongitude>",
  ]) {
    expect(photoLocation(Buffer.concat([jxl, box("xml ", ascii(value))]))).toBe(
      "found",
    );
    expect(photoLocation(Buffer.concat([tiff(false), ascii(value)]))).toBe(
      "found",
    );
  }
  expect(
    photoLocation(
      Buffer.concat([
        tiff(false),
        ascii("<exif:GPSLatitudeRef>N</exif:GPSLatitudeRef>"),
      ]),
    ),
  ).toBe("none");
});

test("[control:photo-location-text] ordinary words are not camera signatures", () => {
  for (const header of [
    "GIF89a explained",
    "GIF89a,year\tprice\r\n",
    "IIRS,year",
    "IIRO VIRTANEN",
    "MMORPG design notes",
    "FOVb,year,value",
    "FUJIFILM receipts",
    "%PDF-1.4",
    "8BPS",
    "PK\x03\x04",
    "\xff\xd8\xff",
    "\x89PNG\r\n\x1a\n",
    "RIFFtestWEBP",
    "\0\0\0\x18ftypheic",
    "\0\0\0\x18ftypavif",
    "\0\0\0\x18ftypqt  ",
  ]) {
    expect(photoLocation(ascii(header + xmp))).toBe("other");
  }
});

const gif = ascii("GIF89a\x01\0\x01\0\0\0\0");
const xmpHeader = ascii("!\xff\x0bXMP DataXMP");
const trailer = Buffer.from([
  1,
  ...Array.from({ length: 256 }, (_, i) => 255 - i),
  0,
]);
const gifEnd = ascii(",\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;");
const pieces = (...parts: string[]) =>
  Buffer.concat([
    ...parts.map((s) => Buffer.concat([Buffer.from([s.length]), ascii(s)])),
    Buffer.of(0),
  ]);
test("[control:photo-location-gif] GIF keeps an animation, checks XMP split across blocks and stops on opaque metadata", () => {
  const picture = (data: Uint8Array) =>
    Buffer.concat([gif, xmpHeader, data, gifEnd]);
  expect(photoLocation(Buffer.concat([gif, gifEnd]))).toBe("none");
  expect(photoLocation(picture(Buffer.concat([ascii(xmp), trailer])))).toBe(
    "found",
  );
  const palette = Buffer.alloc(256 * 3, 64);
  expect(
    photoLocation(
      Buffer.concat([
        ascii("GIF89a    \xc7\x87 "),
        palette,
        xmpHeader,
        ascii(xmp),
        trailer,
        gifEnd,
      ]),
    ),
  ).toBe("found");
  expect(
    photoLocation(picture(pieces("<x:xmpmeta exif:GPSLa", 'titude="1,2N"/>'))),
  ).toBe("found");
  expect(photoLocation(picture(pieces("<x:xmpmeta/>")))).toBe("none");
  for (const size of [60, 239]) {
    const part = "<x:xmpmeta".padEnd(size - 11) + " exif:GPSLa";
    expect(photoLocation(picture(pieces(part, 'titude="0,0N"/>')))).toBe(
      "found",
    );
  }
  expect(photoLocation(picture(ascii("<x:xmpmeta")))).toBe("unreadable");
  expect(photoLocation(picture(ascii("\xffbroken")))).toBe("unreadable");
  expect(
    photoLocation(
      picture(Buffer.concat([Buffer.from(xmp, "utf16le"), trailer])),
    ),
  ).toBe("unreadable");
});

test("[control:photo-location-limits] both adapters stop on loops, unreasonable counts and repeated metadata", async () => {
  const cycle = Buffer.from(tiff(false));
  cycle.writeUInt32LE(8, 118);
  const many = Buffer.from(tiff(false));
  many.writeUInt16LE(65535, 8);
  const overflow = ascii("II+\0\x08\0\0\0\xff\xff\xff\xff\xff\xff\xff\xff");
  const repeated = Buffer.concat([
    gif,
    Buffer.alloc(25 * 1024 * 1024 - gif.length, "GPSLatitudeRef"),
  ]);
  const tooManyChildren = Buffer.from(tiff(true));
  tooManyChildren.writeUInt16LE(0x14a, 118);
  tooManyChildren.writeUInt32LE(65, 122);
  for (const bytes of [cycle, many, overflow, repeated, tooManyChildren]) {
    let reads = 0;
    const blob = new Blob([bytes]);
    const source = {
      size: blob.size,
      slice(from: number, end: number) {
        reads++;
        expect(end - from).toBeLessThanOrEqual(1024 * 1024 + 128);
        return blob.slice(from, end);
      },
    };
    expect(photoLocation(bytes)).toBe("unreadable");
    expect(await photoLocationInFile(source)).toBe("unreadable");
    expect(reads).toBeLessThanOrEqual(3);
  }
});

function scatteredPages(count: number) {
  const scattered = Buffer.alloc(200_000);
  scattered.set(ascii("II*\0\x08\0\0\0"));
  // Each page points to the same distant pair of child directories.
  const children = 100_000;
  scattered.writeUInt32LE(children + 8, children);
  scattered.writeUInt32LE(children + 14, children + 4);
  for (let i = 0; i < count; i++) {
    const at = 8 + i * 18;
    scattered.writeUInt16LE(1, at);
    scattered.writeUInt16LE(330, at + 2);
    scattered.writeUInt16LE(4, at + 4);
    scattered.writeUInt32LE(2, at + 6);
    scattered.writeUInt32LE(children, at + 10);
    if (i + 1 < count) scattered.writeUInt32LE(at + 18, at + 14);
  }
  return scattered;
}

test("a long directory chain and scattered reads stop at the same limits in both adapters", async () => {
  const chain = Buffer.alloc(8 + 6 * 1001);
  chain.set(ascii("II*\0\x08\0\0\0"));
  for (let i = 0; i < 999; i++) chain.writeUInt32LE(14 + i * 6, 10 + i * 6);
  expect(photoLocation(chain)).toBe("none");
  chain.writeUInt32LE(8 + 6 * 1000, 10 + 6 * 999);
  const shorter = scatteredPages(450);
  expect(photoLocation(shorter)).toBe("none");
  expect(await photoLocationInFile(new Blob([shorter]))).toBe("none");
  for (const bytes of [chain, scatteredPages(600)]) {
    let total = 0;
    const file = new Blob([bytes]);
    const source = {
      size: file.size,
      slice(from: number, end: number) {
        total += end - from;
        return file.slice(from, end);
      },
    };
    expect(photoLocation(bytes)).toBe("unreadable");
    expect(await photoLocationInFile(source)).toBe("unreadable");
    expect(total).toBeLessThanOrEqual(bytes.length + 4 * 1024 * 1024);
  }
});

test("[control:photo-location-slices] a file and a view with a nonzero offset give the same answer without changing any bytes", async () => {
  for (const [bytes, expected] of [
    [tiff(true), "found"],
    [tiff(false), "none"],
    [ascii("GIF89a notes"), "other"],
    [Buffer.concat([cr3, box("CMT4", noFix)]), "none"],
    [Buffer.concat([gif, xmpHeader, ascii(xmp), trailer, gifEnd]), "found"],
  ] as const) {
    const view = Buffer.concat([Buffer.alloc(15), bytes, tiff(true)]).subarray(
      15,
      15 + bytes.length,
    );
    expect(photoLocation(view)).toBe(expected);
    expect(await photoLocationInFile(new Blob([view]))).toBe(expected);
    expect(view).toEqual(Buffer.from(bytes));
  }
  expect(
    await photoLocationInFile({ size: 20, slice: () => new Blob([]) }),
  ).toBe("unreadable");
  expect(
    await photoLocationInFile({
      size: 20,
      slice: () => {
        throw new Error("file changed");
      },
    }),
  ).toBe("unreadable");
});

function bigTiff(little: boolean) {
  const bytes = new Uint8Array(112);
  const view = new DataView(bytes.buffer);
  const word = (at: number, value: number) =>
    view.setBigUint64(at, BigInt(value), little);
  const short = (at: number, value: number) =>
    view.setUint16(at, value, little);
  short(0, little ? 0x4949 : 0x4d4d);
  short(2, 43);
  short(4, 8);
  word(8, 16);
  word(16, 1);
  short(24, 0x8825);
  short(26, 4);
  word(28, 1);
  view.setUint32(36, 52, little);
  word(52, 1);
  short(60, 4);
  short(62, 5);
  word(64, 3);
  word(72, 88);
  for (const at of [92, 100, 108]) view.setUint32(at, 1, little);
  return bytes;
}

test("[control:photo-location-headers] both readers recognise photo types by their bytes and leave the other formats alone", async () => {
  const cases: [Uint8Array, PhotoLocation][] = [
    [bigTiff(true), "found"],
    [bigTiff(false), "found"],
    [Buffer.concat([jxl, box("xml ", ascii(xmp))]), "found"],
    [Buffer.concat([jxl, box("brob", ascii("Exif"))]), "unreadable"],
    [Buffer.concat([ascii("GIF87a"), gif.subarray(6), gifEnd]), "none"],
    [ascii("GIF89a,year,price\n"), "other"],
    [Buffer.from("GIF89a,商品,単価\n"), "other"],
    [ascii("II2026HEAPCCDR,sales"), "other"],
    [ascii("FUJIFILMCCD-RAW notes"), "other"],
    [ascii("1234ftypcrx example"), "other"],
    [ascii("This note has a phrase   ARECOYK"), "other"],
    [ascii("FOVb design notes"), "other"],
    [ascii("\xff\x0a\x10\x20"), "none"],
    [ascii("\0\0\0\x18ftypheic"), "other"],
    [ascii("\0\0\0\x18ftypisom"), "other"],
    [ascii("\0\0\0\x18ftypavif"), "other"],
    [ascii("BM\0\0\0\0\0\0\0\0"), "other"],
    [ascii("<svg/>"), "other"],
    [ascii("\x89PNG\r\n\x1a\n"), "other"],
    [ascii("\xff\xd8\xff"), "other"],
    [ascii("RIFF\0\0\0\0WEBP"), "other"],
  ];
  for (const [header, little] of [
    ["IIRO", true],
    ["IIRS", true],
    ["MMOR", false],
    ["IIU\0", true],
  ] as const) {
    const raw = tiff(true, little);
    raw.set(ascii(header));
    cases.push([raw, "found"]);
  }
  for (const [bytes, want] of cases) {
    expect(
      photoLocation(bytes),
      Buffer.from(bytes.subarray(0, 16)).toString("hex"),
    ).toBe(want);
    expect(await photoLocationInFile(new Blob([new Uint8Array(bytes)]))).toBe(
      want,
    );
  }
});
test("a TIFF subdirectory may also be a sibling, and GeoTIFF map data is separate from camera GPS", () => {
  const bytes = Buffer.alloc(58);
  bytes.set(ascii("II*\0\x08\0\0\0"));
  bytes.writeUInt16LE(1, 8);
  bytes.writeUInt16LE(330, 10);
  bytes.writeUInt16LE(13, 12);
  bytes.writeUInt32LE(2, 14);
  bytes.writeUInt32LE(26, 18);
  bytes.writeUInt32LE(34, 26);
  bytes.writeUInt32LE(40, 30);
  bytes.writeUInt32LE(40, 36);
  bytes.writeUInt16LE(1, 40);
  bytes.writeUInt16LE(34735, 42);
  expect(photoLocation(bytes)).toBe("none");
  bytes.writeUInt32LE(34, 54);
  expect(photoLocation(bytes)).toBe("unreadable");
});
