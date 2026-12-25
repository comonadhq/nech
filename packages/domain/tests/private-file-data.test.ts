import { crc32 } from "node:zlib";
import { describe, expect, spyOn, test } from "bun:test";
import { computeSha256Hex } from "@nech/auth";
import { Effect } from "effect";
import {
  buildPublishArtefactCommand,
  detectMimeFromBytes,
  MAX_ARTEFACT_UPLOAD_BYTES,
} from "../src/artefacts";
import { removePrivateFileData } from "../src/private-file-data";

const latin1 = (value: string) => Buffer.from(value, "latin1");
const u16 = (value: number) => Buffer.from([value >> 8, value & 0xff]);
const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const PLACE = "51.5074N 0.1278W";

function exifTiff(orientation: number | null): Buffer {
  const entry = (tag: number, type: number, count: number, value: Buffer) =>
    Buffer.concat([u16(tag), u16(type), u32(count), value]);
  const entries = [
    ...(orientation === null
      ? []
      : [entry(0x0112, 3, 1, Buffer.concat([u16(orientation), u16(0)]))]),
    entry(0x8825, 4, 1, u32(0)),
  ];
  return Buffer.concat([
    latin1("MM\0*"),
    u32(8),
    u16(entries.length),
    ...entries,
    u32(0),
    latin1(PLACE),
  ]);
}

const segment = (marker: number, body: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), u16(body.length + 2), body]);
const START = Buffer.from([0xff, 0xd8]);
const END = Buffer.from([0xff, 0xd9]);
const JFIF = segment(0xe0, latin1("JFIF\0\x01\x02\0\0\x01\0\x01\0\0"));
const COLOURS = segment(0xe2, latin1("ICC_PROFILE\0\x01\x01display p3"));
const TABLES = segment(0xdb, Buffer.alloc(65));
const PIXELS = Buffer.concat([
  segment(0xda, Buffer.alloc(8)),
  Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]),
]);
const exifSegment = (orientation: number | null) =>
  segment(0xe1, Buffer.concat([latin1("Exif\0\0"), exifTiff(orientation)]));
const CLEAN_PHOTO = Buffer.concat([START, JFIF, COLOURS, TABLES, PIXELS, END]);

const chunk = (type: string, body: Buffer) =>
  Buffer.concat([
    u32(body.length),
    latin1(type),
    body,
    u32(crc32(Buffer.concat([latin1(type), body])) >>> 0),
  ]);
const PNG_START = latin1("\x89PNG\r\n\x1a\n");
const CLEAN_PNG = Buffer.concat([
  PNG_START,
  chunk("IHDR", Buffer.alloc(13)),
  chunk("iCCP", latin1("p3\0\0colours")),
  chunk("IDAT", latin1("pixels")),
  chunk("IEND", Buffer.alloc(0)),
]);

const riffChunk = (type: string, body: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([
    latin1(type),
    size,
    body,
    Buffer.alloc(body.length % 2),
  ]);
};
const webp = (...chunks: readonly Buffer[]) =>
  riffChunk("RIFF", Buffer.concat([latin1("WEBP"), ...chunks]));
const extended = (flags: number) =>
  riffChunk("VP8X", Buffer.concat([Buffer.from([flags]), Buffer.alloc(9)]));

const box = (type: string, ...body: readonly Buffer[]) => {
  const content = Buffer.concat([...body]);
  return Buffer.concat([u32(content.length + 8), latin1(type), content]);
};
const VERSION_0 = Buffer.alloc(4);
const VERSION_2 = Buffer.from([2, 0, 0, 0]);

function iPhonePhoto(): { bytes: Buffer; exifAt: number; exif: Buffer } {
  const exif = Buffer.concat([u32(6), latin1("Exif\0\0"), exifTiff(6)]);
  const pixels = latin1("pixels of the photo");
  const item = (id: number, type: string, more = "") =>
    box("infe", VERSION_2, u16(id), u16(0), latin1(type), latin1(`\0${more}`));
  const head = (exifAt: number) =>
    Buffer.concat([
      box("ftyp", latin1("heic\0\0\0\0mif1heic")),
      box(
        "meta",
        VERSION_0,
        box("iinf", VERSION_0, u16(2), item(1, "hvc1"), item(2, "Exif")),
        box(
          "iloc",
          VERSION_0,
          Buffer.from([0x44, 0x00]),
          u16(2),
          Buffer.concat([
            u16(1),
            u16(0),
            u16(1),
            u32(exifAt + exif.length),
            u32(pixels.length),
          ]),
          Buffer.concat([
            u16(2),
            u16(0),
            u16(1),
            u32(exifAt),
            u32(exif.length),
          ]),
        ),
      ),
    ]);
  const exifAt = head(0).length + 8;
  return {
    bytes: Buffer.concat([head(exifAt), box("mdat", exif, pixels)]),
    exifAt,
    exif,
  };
}

describe("[control:files-private-data] Nech removes the place from a photo", () => {
  test("a photo keeps its colours, its pixels and its rotation", () => {
    const photo = Buffer.concat([
      START,
      exifSegment(6),
      JFIF,
      segment(0xe1, latin1(`http://ns.adobe.com/xap/1.0/\0<x>${PLACE}</x>`)),
      COLOURS,
      segment(0xed, latin1(`Photoshop 3.0\0${PLACE}`)),
      segment(0xfe, latin1(PLACE)),
      TABLES,
      PIXELS,
      END,
    ]);
    const cleaned = removePrivateFileData(photo, "image/jpeg");
    expect(cleaned.kind).toBe("removed");
    if (cleaned.kind !== "removed") return;
    expect(Buffer.from(cleaned.bytes).includes(PLACE)).toBe(false);
    const rotation = Buffer.concat([
      latin1("Exif\0\0MM\0*"),
      u32(8),
      u16(1),
      u16(0x0112),
      u16(3),
      u32(1),
      u16(6),
      u16(0),
      u32(0),
    ]);
    expect(Buffer.from(cleaned.bytes)).toEqual(
      Buffer.concat([
        START,
        segment(0xe1, rotation),
        JFIF,
        COLOURS,
        TABLES,
        PIXELS,
        END,
      ]),
    );
  });

  test("a photo that needs no rotation gets no block for it", () => {
    for (const orientation of [1, 0, 9, null]) {
      const photo = Buffer.concat([
        START,
        JFIF,
        exifSegment(orientation),
        COLOURS,
        TABLES,
        PIXELS,
        END,
      ]);
      expect(removePrivateFileData(photo, "image/jpeg")).toEqual({
        kind: "removed",
        bytes: new Uint8Array(CLEAN_PHOTO),
      });
    }
  });

  test("the first notes decide about the rotation, as in a browser", () => {
    const photo = Buffer.concat([
      START,
      exifSegment(1),
      exifSegment(6),
      TABLES,
      PIXELS,
      END,
    ]);
    expect(removePrivateFileData(photo, "image/jpeg")).toEqual({
      kind: "removed",
      bytes: new Uint8Array(Buffer.concat([START, TABLES, PIXELS, END])),
    });
  });

  test("a second photo behind the first one goes away", () => {
    const hidden = Buffer.concat([CLEAN_PHOTO, START, exifSegment(1), END]);
    expect(removePrivateFileData(hidden, "image/jpeg")).toEqual({
      kind: "removed",
      bytes: new Uint8Array(CLEAN_PHOTO),
    });
  });

  test("a photo with no private data stays the same file", () => {
    expect(removePrivateFileData(CLEAN_PHOTO, "image/jpeg").kind).toBe("kept");
    expect(removePrivateFileData(CLEAN_PNG, "image/png").kind).toBe("kept");
  });

  test("a second pass changes nothing", () => {
    const photo = Buffer.concat([START, exifSegment(8), TABLES, PIXELS, END]);
    const first = removePrivateFileData(photo, "image/jpeg");
    if (first.kind !== "removed") throw new Error("expected a change");
    expect(removePrivateFileData(first.bytes, "image/jpeg").kind).toBe("kept");
  });

  test("a PNG loses its text and its place, and keeps its colours", () => {
    const picture = Buffer.concat([
      CLEAN_PNG.subarray(0, CLEAN_PNG.length - 12),
      chunk("tEXt", latin1(`parameters\0a secret instruction`)),
      chunk("iTXt", latin1(`XML:com.adobe.xmp\0\0\0\0\0${PLACE}`)),
      chunk("eXIf", exifTiff(1)),
      chunk("IEND", Buffer.alloc(0)),
      latin1(PLACE),
    ]);
    expect(removePrivateFileData(picture, "image/png")).toEqual({
      kind: "removed",
      bytes: new Uint8Array(CLEAN_PNG),
    });
  });

  test("a WebP loses its place, and its first block says so", () => {
    const pixels = riffChunk("VP8 ", latin1("pixels!"));
    const picture = webp(
      extended(0x2c),
      riffChunk("ICCP", latin1("colours")),
      pixels,
      riffChunk("EXIF", exifTiff(1)),
      riffChunk("XMP ", latin1(PLACE)),
    );
    expect(removePrivateFileData(picture, "image/webp")).toEqual({
      kind: "removed",
      bytes: new Uint8Array(
        webp(extended(0x20), riffChunk("ICCP", latin1("colours")), pixels),
      ),
    });
  });

  test("a WebP loses each byte after its end", () => {
    const clean = webp(riffChunk("VP8 ", latin1("pixels")));
    const longer = Buffer.concat([clean, latin1(PLACE)]);
    expect(removePrivateFileData(longer, "image/webp")).toEqual({
      kind: "removed",
      bytes: new Uint8Array(clean),
    });
  });

  test("a WebP that lies on its side keeps its rotation", () => {
    const pixels = riffChunk("VP8 ", latin1("pixels"));
    const cleaned = removePrivateFileData(
      webp(extended(0x08), pixels, riffChunk("EXIF", exifTiff(6))),
      "image/webp",
    );
    if (cleaned.kind !== "removed") throw new Error("expected a change");
    const bytes = Buffer.from(cleaned.bytes);
    expect(bytes.includes(PLACE)).toBe(false);
    expect(bytes[20]).toBe(0x08);
    expect(bytes.includes(latin1("EXIFMM\0*").subarray(0, 4))).toBe(true);
  });

  test("an iPhone photo keeps its length, and only the private part is empty", () => {
    const { bytes, exifAt, exif } = iPhonePhoto();
    const before = Buffer.from(bytes);
    const cleaned = removePrivateFileData(bytes, "image/heic");
    if (cleaned.kind !== "removed") throw new Error("expected a change");
    const expected = Buffer.from(before);
    expected.fill(0, exifAt, exifAt + exif.length);
    expect(Buffer.from(cleaned.bytes)).toEqual(expected);
    expect(bytes).toEqual(before);
    expect(removePrivateFileData(cleaned.bytes, "image/heic").kind).toBe(
      "kept",
    );
  });

  test("a film loses the place that the phone wrote", () => {
    const film = Buffer.concat([
      box("ftyp", latin1("qt  \0\0\0\0qt  ")),
      box("mdat", latin1("pictures and sound")),
      box(
        "moov",
        box("mvhd", Buffer.alloc(20)),
        box("trak", box("tkhd", Buffer.alloc(20)), box("udta", latin1(PLACE))),
        box("udta", box("\u00a9xyz", latin1(PLACE))),
        box("meta", latin1(`com.apple.quicktime.location ${PLACE}`)),
      ),
    ]);
    const cleaned = removePrivateFileData(film, "video/quicktime");
    if (cleaned.kind !== "removed") throw new Error("expected a change");
    const bytes = Buffer.from(cleaned.bytes);
    expect(bytes.length).toBe(film.length);
    expect(bytes.includes(PLACE)).toBe(false);
    expect(bytes.includes("pictures and sound")).toBe(true);
    expect(bytes.includes("tkhd")).toBe(true);
  });

  const boxes = {
    header: box("mvhd", Buffer.alloc(20)),
    place: box("udta", box("\u00a9xyz", latin1(PLACE))),
  };

  test("a film loses the early copy of its header, as an iPhone writes it", () => {
    const early = box("hoov", boxes.header, boxes.place);
    const film = Buffer.concat([
      box("ftyp", latin1("qt  \0\0\0\0qt  ")),
      box("mdat", latin1("hoov is no header here"), early, latin1("pictures")),
      box("moov", boxes.header),
    ]);
    const cleaned = removePrivateFileData(film, "video/quicktime");
    if (cleaned.kind !== "removed") throw new Error("expected a change");
    const bytes = Buffer.from(cleaned.bytes);
    expect(bytes.includes(PLACE)).toBe(false);
    expect(bytes.includes("hoov is no header here")).toBe(true);
    expect(bytes.includes("pictures")).toBe(true);
    expect(bytes.length).toBe(film.length);
  });

  test("a film with no brand is a film, as in a Live Photo", () => {
    const film = Buffer.concat([
      box("wide"),
      box("mdat", latin1("pictures")),
      box("moov", boxes.header, boxes.place),
    ]);
    expect(detectMimeFromBytes(film)).toBe("video/quicktime");
    expect(detectMimeFromBytes(film.subarray(0, 24))).not.toBe(
      "video/quicktime",
    );
    const cleaned = removePrivateFileData(film, "video/quicktime");
    expect(cleaned.kind).toBe("removed");
  });

  test("a film loses the place in each part around it", () => {
    for (const path of [["moof"], ["moof", "traf"], ["moov", "trak", "mdia"]]) {
      const film = Buffer.concat([
        box("ftyp", latin1("isom\0\0\0\0isom")),
        path.reduceRight((inner, type) => box(type, inner), boxes.place),
      ]);
      const cleaned = removePrivateFileData(film, "video/mp4");
      if (cleaned.kind !== "removed") throw new Error("expected a change");
      expect(Buffer.from(cleaned.bytes).includes(PLACE)).toBe(false);
    }
  });

  test("a photo with a small film inside keeps only the photo", () => {
    const { bytes } = iPhonePhoto();
    const film = box("mpvd", box("moov", boxes.header, boxes.place));
    const notes = box("sefd", latin1("MCC_Data 234"));
    const cleaned = removePrivateFileData(
      Buffer.concat([bytes, film, notes]),
      "image/heic",
    );
    if (cleaned.kind !== "removed") throw new Error("expected a change");
    const result = Buffer.from(cleaned.bytes);
    expect(result.length).toBe(bytes.length + film.length + notes.length);
    expect(result.includes(PLACE)).toBe(false);
    expect(result.includes("MCC_Data")).toBe(false);
    expect(result.includes("pixels of the photo")).toBe(true);
  });

  test("other files stay the same", () => {
    const invoice = latin1(`%PDF-1.7 ${PLACE}`);
    expect(removePrivateFileData(invoice, "application/pdf").kind).toBe("kept");
  });
});

describe("[control:files-damaged-photo] A damaged photo never goes out with its place", () => {
  const damaged = Buffer.concat([
    START,
    exifSegment(1),
    Buffer.from([0x00, 0x11, 0x22]),
  ]);

  test("Nech refuses a photo that it cannot read, when it holds private data", () => {
    expect(removePrivateFileData(damaged, "image/jpeg")).toEqual({
      kind: "unreadable",
    });
    const png = Buffer.concat([
      PNG_START,
      u32(999),
      latin1("eXIf"),
      exifTiff(1),
    ]);
    expect(removePrivateFileData(png, "image/png")).toEqual({
      kind: "unreadable",
    });
  });

  test("Nech refuses a photo whose private part lies inside a different item", () => {
    const item = (id: number, type: string) =>
      box("infe", VERSION_2, u16(id), u16(0), latin1(`${type}\0`));
    const pixels = latin1("pixels of the photo");
    const photo = (method: number, from: number) =>
      Buffer.concat([
        box("ftyp", latin1("heic\0\0\0\0mif1heic")),
        box(
          "meta",
          VERSION_0,
          box("iinf", VERSION_0, u16(2), item(1, "hvc1"), item(2, "Exif")),
          box(
            "iloc",
            Buffer.from([1, 0, 0, 0, 0x44, 0]),
            u16(1),
            ...[2, method, 0, 1].map(u16),
            u32(from),
            u32(6),
          ),
        ),
        box("mdat", pixels, latin1("Exif\0\0")),
      ]);
    const pixelsAt = photo(0, 0).indexOf(pixels);
    const inTheFile = photo(0, pixelsAt + pixels.length);
    const cleaned = removePrivateFileData(inTheFile, "image/heic");
    expect(cleaned.kind).toBe("removed");
    for (const method of [2, 3, 15]) {
      expect(
        removePrivateFileData(photo(method, pixelsAt), "image/heic").kind,
      ).toBe("unreadable");
    }
  });

  test("Nech refuses a film with notes that has a wrong end", () => {
    const film = Buffer.concat([
      box("ftyp", latin1("isom\0\0\0\0isom")),
      box("moov", box("uuid", latin1("the serial number of the camera"))),
      Buffer.alloc(4),
    ]);
    expect(removePrivateFileData(film, "video/mp4").kind).toBe("unreadable");
  });

  test("Nech keeps a damaged photo with no private data", () => {
    const cut = Buffer.concat([START, JFIF, Buffer.from([0x00, 0x11])]);
    expect(removePrivateFileData(cut, "image/jpeg").kind).toBe("kept");
  });

  test("a photo that ends too early keeps its pixels", () => {
    const cut = Buffer.concat([START, exifSegment(1), TABLES, PIXELS]);
    expect(removePrivateFileData(cut, "image/jpeg")).toEqual({
      kind: "removed",
      bytes: new Uint8Array(Buffer.concat([START, TABLES, PIXELS])),
    });
  });

  test("a damaged photo with IPTC or a text block stays out", () => {
    const iptc = segment(0xed, latin1(`Photoshop 3.0\0${PLACE}`));
    const jpeg = Buffer.concat([START, iptc, Buffer.from([0x00, 0x11])]);
    const png = Buffer.concat([
      PNG_START,
      chunk("tEXt", latin1(`Location\0${PLACE}`)),
      u32(999),
    ]);
    expect(removePrivateFileData(jpeg, "image/jpeg").kind).toBe("unreadable");
    expect(removePrivateFileData(png, "image/png").kind).toBe("unreadable");
  });

  test("each cut of a photo ends, and none of them keeps the place", () => {
    const heic = iPhonePhoto().bytes;
    const jpeg = Buffer.concat([START, exifSegment(6), TABLES, PIXELS, END]);
    for (const [bytes, type] of [
      [jpeg, "image/jpeg"],
      [heic, "image/heic"],
    ] as const) {
      for (let length = 0; length <= bytes.length; length += 1) {
        const cut = bytes.subarray(0, length);
        const cleaned = removePrivateFileData(cut, type);
        if (cleaned.kind === "unreadable") continue;
        expect(Buffer.from(cleaned.bytes).includes(PLACE)).toBe(false);
      }
    }
  });
});

describe("[control:files-upload-hash] An upload with private data", () => {
  const photo = Buffer.concat([START, exifSegment(1), TABLES, PIXELS, END]);
  const cleaned = Buffer.concat([START, TABLES, PIXELS, END]);
  const upload = (bytes: Buffer, expectedSha256?: string) =>
    Effect.runSync(
      Effect.result(
        buildPublishArtefactCommand(
          {
            conversationId: "10000000-0000-4000-8000-000000000001",
            title: "The window from the street",
            filename: "window.jpg",
            mimeType: "image/jpeg",
            idempotencyKey: "photo-1",
            ...(expectedSha256 === undefined ? {} : { expectedSha256 }),
          },
          bytes,
          MAX_ARTEFACT_UPLOAD_BYTES,
        ),
      ),
    );

  test("Nech stores the clean photo with the hash of the clean photo", () => {
    const command = upload(photo, computeSha256Hex(photo));
    expect(command).toMatchObject({
      _tag: "Success",
      success: {
        bytes: new Uint8Array(cleaned),
        sizeBytes: cleaned.length,
        sha256: computeSha256Hex(cleaned),
      },
    });
  });

  test("the hash of the sender is about the file that the sender has", () => {
    expect(upload(photo, computeSha256Hex(cleaned))).toMatchObject({
      _tag: "Failure",
      failure: { reason: "expectedSha256 does not match uploaded content" },
    });
  });

  test("a damaged photo with private data gets a next step", () => {
    const damaged = Buffer.concat([START, exifSegment(1), Buffer.from([0, 1])]);
    expect(upload(damaged)).toMatchObject({
      _tag: "Failure",
      failure: {
        _tag: "InvalidInput",
        reason:
          "Nech cannot remove the private data from this file, because it cannot read the structure. Save the file again and upload it",
      },
    });
  });
});

describe("[control:files-bounded-work] The work for one file has a limit", () => {
  const LIMIT_MS = 1_000;
  const FILE_BYTES = 4_000_000;
  const heicWith = (locations: Buffer) => {
    const head = Buffer.concat([
      box("ftyp", latin1("heic\0\0\0\0mif1")),
      box(
        "meta",
        VERSION_0,
        box(
          "iinf",
          VERSION_0,
          u16(1),
          box("infe", VERSION_2, u16(2), u16(0), latin1("Exif\0")),
        ),
        box("iloc", VERSION_0, locations),
      ),
    ]);
    return Buffer.concat([
      head,
      box("mdat", Buffer.alloc(Math.max(0, FILE_BYTES - head.length - 8), 1)),
    ]);
  };
  const item = (extents: Buffer, count: number) =>
    Buffer.concat([u16(2), u16(0), u16(count), extents]);

  test.each([
    [
      "extents that lie on each other",
      () =>
        heicWith(
          Buffer.concat([
            Buffer.from([0x44, 0]),
            u16(1),
            item(
              Buffer.concat(
                Array.from({ length: 60_000 }, () =>
                  Buffer.concat([u32(700_000), u32(3_000_000)]),
                ),
              ),
              60_000,
            ),
          ]),
        ),
    ],
    [
      "millions of small extents",
      () =>
        heicWith(
          Buffer.concat([
            Buffer.from([0x01, 0]),
            u16(50),
            ...Array.from({ length: 50 }, () =>
              item(Buffer.alloc(65_535, 1), 65_535),
            ),
          ]),
        ),
    ],
    [
      "extents with no size",
      () =>
        heicWith(
          Buffer.concat([
            Buffer.from([0, 0]),
            u16(65_535),
            Buffer.alloc(3_000_000, 0xff),
          ]),
        ),
    ],
  ])("%s", (_name, make) => {
    const bytes = make();
    const started = performance.now();
    expect(removePrivateFileData(bytes, "image/heic").kind).toBe("unreadable");
    expect(performance.now() - started).toBeLessThan(LIMIT_MS);
  });

  test("the search for an early header stays inside its box", () => {
    const empty = box("mdat");
    const film = Buffer.concat([
      box("ftyp", latin1("qt  \0\0\0\0")),
      ...Array.from({ length: 200 }, () => empty),
      box("mdat", box("hoov", box("mvhd"), box("udta", latin1(PLACE)))),
      box("free", Buffer.alloc(100_000, 1)),
    ]);
    const search = spyOn(Buffer.prototype, "indexOf");
    try {
      const cleaned = removePrivateFileData(film, "video/quicktime");
      if (cleaned.kind !== "removed") throw new Error("expected a change");
      expect(Buffer.from(cleaned.bytes).includes(PLACE)).toBe(false);
      const searched = search.mock.calls.reduce((sum, [, from], call) => {
        const place = search.mock.contexts[call];
        if (!Buffer.isBuffer(place)) throw new Error("expected a buffer");
        return sum + place.length - Number(from ?? 0);
      }, 0);
      expect(searched).toBeGreaterThan(0);
      expect(searched).toBeLessThan(film.length);
    } finally {
      search.mockRestore();
    }
  });

  test("an item that points at the head of the file erases nothing", () => {
    const bytes = heicWith(
      Buffer.concat([
        Buffer.from([0x44, 0]),
        u16(1),
        item(Buffer.concat([u32(0), u32(400)]), 1),
      ]),
    );
    expect(removePrivateFileData(bytes, "image/heic").kind).toBe("unreadable");
  });

  test("a film with very many boxes stays out when it has notes", () => {
    const empty = box("free");
    const trak = box("trak", ...Array.from({ length: 6_000 }, () => empty));
    const film = Buffer.concat([
      box("ftyp", latin1("isom\0\0\0\0isom")),
      box("moov", trak, trak, box("udta", box("loci", latin1(PLACE)))),
    ]);
    expect(removePrivateFileData(film, "video/mp4").kind).toBe("unreadable");
  });

  test("a list of brands as long as the file costs nothing", () => {
    const bytes = Buffer.alloc(FILE_BYTES, "abcd");
    bytes.set([0, 1, 0, 0], 0);
    bytes.write("ftypheic", 4, "latin1");
    const started = performance.now();
    expect(detectMimeFromBytes(bytes)).toBe("image/heic");
    expect(performance.now() - started).toBeLessThan(LIMIT_MS);
  });
});
