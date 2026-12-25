import { crc32 } from "node:zlib";

export type PrivateFileDataResult =
  | { readonly kind: "kept"; readonly bytes: Uint8Array }
  | { readonly kind: "removed"; readonly bytes: Uint8Array }
  | { readonly kind: "unreadable" };

type Cleaned = Uint8Array | null;

const EXIF_PREFIX = Buffer.from("Exif\0\0", "latin1");
const EXIF_NAME = EXIF_PREFIX.subarray(0, 5);
const ICC_PREFIX = Buffer.from("ICC_PROFILE\0", "latin1");
const JFIF_PREFIX = Buffer.from("JFIF\0", "latin1");
const PRIVATE_DATA_SIGNS = [
  "Exif",
  "eXIf",
  "EXIF",
  "http://ns.adobe.com/",
  "Photoshop 3.0",
  "tEXt",
  "zTXt",
  "iTXt",
] as const;

function view(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function uintAt(bytes: Buffer, offset: number, size: number): number {
  let value = offset < 0 ? Number.NaN : 0;
  for (let at = offset; at < offset + size; at += 1) {
    value = value * 256 + (bytes[at] ?? Number.NaN);
  }
  return value;
}

function asciiAt(bytes: Buffer, offset: number): string {
  return bytes.toString("latin1", offset, offset + 4);
}

function beginsWith(bytes: Buffer, prefix: Buffer): boolean {
  return bytes.subarray(0, prefix.length).equals(prefix);
}

const ROOM_FOR_ONE_ROTATION = 64;

function outputFor(source: Buffer): {
  readonly add: (part: Buffer) => void;
  readonly written: () => Buffer;
} {
  const target = Buffer.alloc(source.length + ROOM_FOR_ONE_ROTATION);
  let length = 0;
  return {
    add: (part) => {
      part.copy(target, length);
      length += part.length;
    },
    written: () => target.subarray(0, length),
  };
}

function readRotation(tiff: Buffer): number | null {
  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const read = (offset: number, size: 2 | 4): number => {
    const part = Buffer.from(tiff.subarray(offset, offset + size));
    return uintAt(order === "II" ? part.reverse() : part, 0, size);
  };
  const directory = read(4, 4);
  const count = read(directory, 2);
  for (let index = 0; index < count; index += 1) {
    const entry = directory + 2 + index * 12;
    if (entry + 12 > tiff.length) return null;
    if (read(entry, 2) !== 0x0112) continue;
    const isOneShort = read(entry + 2, 2) === 3 && read(entry + 4, 4) === 1;
    const rotation = read(entry + 8, 2);
    return isOneShort && rotation >= 2 && rotation <= 8 ? rotation : null;
  }
  return null;
}

function rotationTiff(rotation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("MM\0*", 0, "latin1");
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(rotation, 18);
  return tiff;
}

function rotationSegment(rotation: number): Buffer {
  const body = Buffer.concat([EXIF_PREFIX, rotationTiff(rotation)]);
  return Buffer.concat([Buffer.from([0xff, 0xe1, 0, body.length + 2]), body]);
}

function endOfJpegPixels(bytes: Buffer, from: number): number {
  let at = bytes.indexOf(0xff, from);
  while (at >= 0) {
    const next = bytes[at + 1];
    if (next === undefined) return bytes.length;
    const isPixelData =
      next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7);
    if (!isPixelData) return at;
    at = bytes.indexOf(0xff, at + (next === 0xff ? 1 : 2));
  }
  return bytes.length;
}

function keepsJpegSegment(marker: number, body: Buffer): boolean {
  if (marker === 0xe0) return beginsWith(body, JFIF_PREFIX);
  if (marker === 0xe2) return beginsWith(body, ICC_PREFIX);
  if (marker === 0xee) return true;
  return marker !== 0xfe && !(marker >= 0xe1 && marker <= 0xef);
}

function cleanJpeg(bytes: Buffer): Cleaned {
  const output = outputFor(bytes);
  output.add(bytes.subarray(0, 2));
  let hasExif = false;
  let at = 2;
  while (at < bytes.length) {
    const marker = bytes[at + 1];
    if (bytes[at] !== 0xff || marker === undefined) return null;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      output.add(bytes.subarray(at, at + 2));
      break;
    }
    const end = at + 2 + uintAt(bytes, at + 2, 2);
    if (!(end >= at + 4 && end <= bytes.length)) return null;
    const body = bytes.subarray(at + 4, end);
    if (keepsJpegSegment(marker, body)) {
      output.add(bytes.subarray(at, end));
    } else if (!hasExif && beginsWith(body, EXIF_NAME)) {
      hasExif = true;
      const rotation = readRotation(body.subarray(EXIF_PREFIX.length));
      if (rotation !== null) output.add(rotationSegment(rotation));
    }
    at = end;
    if (marker === 0xda) {
      at = endOfJpegPixels(bytes, end);
      output.add(bytes.subarray(end, at));
    }
  }
  return output.written();
}

const PNG_CHUNKS_OF_THE_PICTURE: ReadonlySet<string> = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "cHRM",
  "gAMA",
  "iCCP",
  "sBIT",
  "sRGB",
  "cICP",
  "mDCV",
  "cLLI",
  "bKGD",
  "hIST",
  "pHYs",
  "sPLT",
  "acTL",
  "fcTL",
  "fdAT",
]);

function rotationChunk(rotation: number): Buffer {
  const content = Buffer.concat([
    Buffer.from("eXIf", "latin1"),
    rotationTiff(rotation),
  ]);
  const chunk = Buffer.alloc(content.length + 8);
  chunk.writeUInt32BE(content.length - 4, 0);
  content.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(content) >>> 0, content.length + 4);
  return chunk;
}

function cleanPng(bytes: Buffer): Cleaned {
  const output = outputFor(bytes);
  output.add(bytes.subarray(0, 8));
  let rotation: number | null = null;
  let at = 8;
  while (at < bytes.length) {
    const end = at + 12 + uintAt(bytes, at, 4);
    if (!(end <= bytes.length)) return null;
    const type = asciiAt(bytes, at + 4);
    if (PNG_CHUNKS_OF_THE_PICTURE.has(type)) {
      output.add(bytes.subarray(at, end));
    } else if (type === "eXIf" && rotation === null) {
      rotation = readRotation(bytes.subarray(at + 8, end - 4));
      if (rotation !== null) output.add(rotationChunk(rotation));
    }
    if (type === "IEND") break;
    at = end;
  }
  return output.written();
}

const WEBP_CHUNKS_OF_THE_PICTURE: ReadonlySet<string> = new Set([
  "VP8 ",
  "VP8L",
  "VP8X",
  "ALPH",
  "ANIM",
  "ANMF",
  "ICCP",
]);
const WEBP_EXIF_FLAG = 0x08;
const WEBP_XMP_FLAG = 0x04;

function riffChunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
}

function cleanWebp(bytes: Buffer): Cleaned {
  if (bytes.length < 12) return null;
  const output = outputFor(bytes);
  output.add(bytes.subarray(0, 12));
  let rotation: number | null = null;
  let at = 12;
  const end = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));
  while (at < end) {
    if (at + 8 > end) return null;
    const size = bytes.readUInt32LE(at + 4);
    if (at + 8 + size > end) return null;
    const body = bytes.subarray(at + 8, at + 8 + size);
    const type = asciiAt(bytes, at);
    if (WEBP_CHUNKS_OF_THE_PICTURE.has(type)) {
      output.add(riffChunk(type, body));
    } else if (type === "EXIF" && rotation === null) {
      rotation = readRotation(
        beginsWith(body, EXIF_PREFIX) ? body.subarray(6) : body,
      );
      if (rotation !== null) {
        output.add(riffChunk("EXIF", rotationTiff(rotation)));
      }
    }
    at += 8 + size + (size % 2);
  }
  const cleaned = output.written();
  if (cleaned.length < 21) return null;
  if (asciiAt(cleaned, 12) === "VP8X") {
    const flags = uintAt(cleaned, 20, 1) & ~(WEBP_EXIF_FLAG | WEBP_XMP_FLAG);
    cleaned[20] = rotation === null ? flags : flags | WEBP_EXIF_FLAG;
  }
  cleaned.writeUInt32LE(cleaned.length - 8, 4);
  return cleaned;
}

const MAX_BOXES = 10_000;

interface MediaBox {
  readonly type: string;
  readonly at: number;
  readonly body: number;
  readonly end: number;
}

function boxesIn(
  bytes: Buffer,
  from: number,
  until: number,
): readonly MediaBox[] | null {
  const boxes: MediaBox[] = [];
  let at = from;
  while (at < until) {
    const size = uintAt(bytes, at, 4);
    const body = size === 1 ? at + 16 : at + 8;
    const end =
      size === 0 ? until : at + (size === 1 ? uintAt(bytes, at + 8, 8) : size);
    if (!(end >= body && end <= until) || boxes.length === MAX_BOXES) {
      return null;
    }
    boxes.push({ type: asciiAt(bytes, at + 4), at, body, end });
    at = end;
  }
  return boxes;
}

const BOXES_AROUND_NOTES: ReadonlySet<string> = new Set([
  "moov",
  "trak",
  "mdia",
  "moof",
  "traf",
]);
const BOXES_WITH_NOTES = ["udta", "meta", "uuid"] as const;
const MAX_BOX_DEPTH = 8;
const EARLY_HEADER = Buffer.from("hoov", "latin1");

function emptyBox(cleaned: Buffer, box: MediaBox): void {
  cleaned.write("free", box.at + 4, "latin1");
  cleaned.fill(0, box.body, box.end);
}

function emptyEarlyHeaders(
  bytes: Buffer,
  cleaned: Buffer,
  data: MediaBox,
): void {
  const inside = bytes.subarray(data.body, data.end);
  let at = inside.indexOf(EARLY_HEADER);
  while (at >= 0) {
    const from = at - 4;
    const end = from + uintAt(inside, from, 4);
    const isHeader =
      asciiAt(inside, at + 8) === "mvhd" && end > at && end <= inside.length;
    if (isHeader) cleaned.fill(0, data.body + at + 4, data.body + end);
    at = inside.indexOf(EARLY_HEADER, isHeader ? end : at + 4);
  }
}

function emptyNotesOfFilm(bytes: Buffer, cleaned: Buffer): boolean {
  let visited = 0;
  const visit = (from: number, until: number, depth: number): boolean => {
    const boxes = boxesIn(bytes, from, until);
    visited += boxes?.length ?? 0;
    if (boxes === null || visited > MAX_BOXES || depth > MAX_BOX_DEPTH) {
      return false;
    }
    return boxes.every((box) => {
      if (BOXES_AROUND_NOTES.has(box.type)) {
        return visit(box.body, box.end, depth + 1);
      }
      if (BOXES_WITH_NOTES.some((type) => type === box.type)) {
        emptyBox(cleaned, box);
      } else if (box.type === "mdat") {
        emptyEarlyHeaders(bytes, cleaned, box);
      }
      return true;
    });
  };
  return visit(0, bytes.length, 0);
}

function cleanFilm(bytes: Buffer): Cleaned {
  const cleaned = Buffer.from(bytes);
  return emptyNotesOfFilm(bytes, cleaned) ? cleaned : null;
}

const FIRST_BOXES_OF_AN_OLD_FILM: ReadonlySet<string> = new Set([
  "moov",
  "mdat",
  "wide",
  "free",
  "skip",
  "pnot",
]);

export function isFilmWithNoBrand(bytes: Uint8Array): boolean {
  const source = view(bytes);
  return (
    source[0] === 0 &&
    FIRST_BOXES_OF_AN_OLD_FILM.has(asciiAt(source, 4)) &&
    boxesIn(source, 0, source.length)?.some((box) => box.type === "moov") ===
      true
  );
}

type PrivateItemKind = "exif" | "xmp";

function privateItemsOf(
  bytes: Buffer,
  itemInfo: MediaBox,
): ReadonlyMap<number, PrivateItemKind> | null {
  const countSize = bytes[itemInfo.body] === 0 ? 2 : 4;
  const entries = boxesIn(bytes, itemInfo.body + 4 + countSize, itemInfo.end);
  if (entries === null) return null;
  const items = new Map<number, PrivateItemKind>();
  for (const entry of entries) {
    const version = bytes[entry.body] ?? 0;
    const idSize = version === 3 ? 4 : 2;
    const type = asciiAt(bytes, entry.body + 4 + idSize + 2);
    const isXmp =
      type === "mime" &&
      bytes.subarray(entry.body, entry.end).includes("rdf+xml");
    if (version >= 2 && (type === "Exif" || isXmp)) {
      items.set(uintAt(bytes, entry.body + 4, idSize), isXmp ? "xmp" : "exif");
    }
  }
  return items;
}

interface FilePart {
  readonly from: number;
  readonly end: number;
}

const IN_THE_FILE = 0;
const IN_THE_DATA_BOX = 1;

function partsOfItems(
  bytes: Buffer,
  itemLocations: MediaBox,
  dataBoxes: readonly MediaBox[],
  items: ReadonlyMap<number, PrivateItemKind>,
): readonly FilePart[] | null {
  const dataStart =
    dataBoxes.find((box) => box.type === "idat")?.body ?? Number.NaN;
  let at = itemLocations.body;
  const take = (size: number): number => {
    const value = uintAt(bytes, at, size);
    at += size;
    return value;
  };
  const version = take(1);
  take(3);
  const sizes = take(1);
  const moreSizes = take(1);
  if (sizes === 0) return null;
  const idSize = version === 2 ? 4 : 2;
  const indexSize = version === 0 ? 0 : moreSizes & 15;
  const parts: FilePart[] = [];
  const found = new Set<number>();
  let emptied = 0;
  const count = take(idSize);
  for (let index = 0; index < count; index += 1) {
    if (at >= itemLocations.end) return null;
    const id = take(idSize);
    const place = version === 0 ? IN_THE_FILE : take(2) & 15;
    if (items.has(id) && place !== IN_THE_FILE && place !== IN_THE_DATA_BOX) {
      return null;
    }
    take(2);
    const base =
      take(moreSizes >> 4) + (place === IN_THE_DATA_BOX ? dataStart : 0);
    const extents = take(2);
    for (let extent = 0; extent < extents; extent += 1) {
      if (at >= itemLocations.end) return null;
      take(indexSize);
      const from = base + take(sizes >> 4);
      const length = take(sizes & 15);
      const kind = items.get(id);
      if (kind === undefined) continue;
      if (kind === "xmp" && length === 0 && (sizes & 15) !== 0) {
        found.add(id);
        continue;
      }
      const end = from + length;
      emptied += length;
      const isInsideTheData = dataBoxes.some(
        (box) => from >= box.body && end <= box.end,
      );
      if (
        !(length > 0 && emptied <= bytes.length && isInsideTheData) ||
        parts.length === MAX_BOXES
      ) {
        return null;
      }
      found.add(id);
      parts.push({ from, end });
    }
  }
  return found.size === items.size ? parts : null;
}

const TOP_BOXES_OF_A_PICTURE: ReadonlySet<string> = new Set([
  "ftyp",
  "meta",
  "mdat",
  "moov",
  "free",
]);

function cleanBrandedPicture(bytes: Buffer): Cleaned {
  const topBoxes = boxesIn(bytes, 0, bytes.length);
  const meta = topBoxes?.find((box) => box.type === "meta");
  if (topBoxes === null || meta === undefined) return null;
  const boxes = boxesIn(bytes, meta.body + 4, meta.end);
  const itemInfo = boxes?.find((box) => box.type === "iinf");
  const itemLocations = boxes?.find((box) => box.type === "iloc");
  if (itemInfo === undefined || itemLocations === undefined) return null;
  const items = privateItemsOf(bytes, itemInfo);
  if (items === null) return null;
  const parts = partsOfItems(
    bytes,
    itemLocations,
    [...topBoxes, ...(boxes ?? [])].filter(
      (box) => box.type === "mdat" || box.type === "idat",
    ),
    items,
  );
  if (parts === null) return null;
  const cleaned = Buffer.from(bytes);
  for (const part of parts) {
    cleaned.subarray(part.from, part.end).fill(0);
  }
  for (const box of topBoxes) {
    if (!TOP_BOXES_OF_A_PICTURE.has(box.type)) emptyBox(cleaned, box);
    if (box.type !== "moov") continue;
    const film = cleaned.subarray(box.at, box.end);
    if (!emptyNotesOfFilm(Buffer.from(film), film)) return null;
  }
  return cleaned;
}

function clean(bytes: Buffer, detectedMimeType: string): Cleaned {
  switch (detectedMimeType) {
    case "image/jpeg":
      return cleanJpeg(bytes);
    case "image/png":
      return cleanPng(bytes);
    case "image/webp":
      return cleanWebp(bytes);
    case "image/heic":
    case "image/avif":
      return cleanBrandedPicture(bytes);
    case "video/mp4":
    case "video/quicktime":
    case "audio/mp4":
      return cleanFilm(bytes);
    default:
      return bytes;
  }
}

export function readPhotoRotation(jpeg: Buffer): number | null {
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1];
    const end = at + 2 + uintAt(jpeg, at + 2, 2);
    if (marker === 0xda || !(end >= at + 4 && end <= jpeg.length)) return null;
    const body = jpeg.subarray(at + 4, end);
    if (marker === 0xe1 && beginsWith(body, EXIF_PREFIX)) {
      return readRotation(body.subarray(EXIF_PREFIX.length));
    }
    at = end;
  }
  return null;
}

/**
 * Removes the place, the device and the notes that a camera or a program wrote
 * into a photo or a film. The pixels, the colours and the rotation stay.
 */
export function removePrivateFileData(
  bytes: Uint8Array,
  detectedMimeType: string,
): PrivateFileDataResult {
  const source = view(bytes);
  const cleaned = clean(source, detectedMimeType);
  if (cleaned === null) {
    const signs = /^(?:audio|video)\//.test(detectedMimeType)
      ? BOXES_WITH_NOTES
      : PRIVATE_DATA_SIGNS;
    return signs.some((sign) => source.includes(sign, 0, "latin1"))
      ? { kind: "unreadable" }
      : { kind: "kept", bytes };
  }
  return source.equals(cleaned)
    ? { kind: "kept", bytes }
    : {
        kind: "removed",
        bytes: new Uint8Array(
          cleaned.buffer,
          cleaned.byteOffset,
          cleaned.byteLength,
        ),
      };
}
