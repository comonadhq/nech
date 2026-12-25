import { readPhotoRotation } from "./private-file-data";

export const PICTURE_SIZE_VALUES = ["chat", "full"] as const;
export type PictureSize = (typeof PICTURE_SIZE_VALUES)[number];

export interface PictureForm {
  readonly longestSide: number;
  readonly maxBytes: number | null;
}

const MAX_BYTES_FOR_AN_AI = 110_000;

export const PICTURE_FORMS = {
  chat: { longestSide: 1024, maxBytes: null },
  full: { longestSide: 2048, maxBytes: null },
  ai: { longestSide: 1024, maxBytes: MAX_BYTES_FOR_AN_AI },
  aiHigh: { longestSide: 2048, maxBytes: MAX_BYTES_FOR_AN_AI },
} as const satisfies Record<PictureSize | "ai" | "aiHigh", PictureForm>;

export const MAX_PICTURE_POINTS = 50_000_000;
export const SHOWN_PICTURE_MIME_TYPE = "image/webp" as const;

const PICTURE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/bmp",
]);

export interface PictureShape {
  readonly width: number;
  readonly height: number;
}

export function isPictureSize(value: string): value is PictureSize {
  return PICTURE_SIZE_VALUES.some((size) => size === value);
}

export function canShowAsPicture(detectedMimeType: string): boolean {
  return PICTURE_MIME_TYPES.has(detectedMimeType);
}

export function pictureTag(
  sha256: string,
  { longestSide, maxBytes }: PictureForm,
): string {
  const limit = maxBytes === null ? "" : `-${maxBytes}`;
  return `${sha256}-${longestSide}${limit}`;
}

export function fitPicture(
  shape: PictureShape,
  longestSide: number,
): PictureShape {
  const scale = Math.min(1, longestSide / Math.max(shape.width, shape.height));
  return {
    width: Math.max(1, Math.round(shape.width * scale)),
    height: Math.max(1, Math.round(shape.height * scale)),
  };
}

interface JpegFrame extends PictureShape {
  readonly comesInManyScans: boolean;
}

const FRAMES_WITH_MANY_SCANS: ReadonlySet<number> = new Set([
  0xc2, 0xc6, 0xca, 0xce,
]);
const NO_FRAME: ReadonlySet<number> = new Set([0xc4, 0xc8, 0xcc]);
const START_OF_A_SCAN = 0xda;

function* jpegSegments(bytes: Buffer) {
  let at = 2;
  while (at + 9 <= bytes.length) {
    const marker = bytes[at + 1] ?? 0;
    if (bytes[at] !== 0xff || marker === 0xff) {
      at += 1;
      continue;
    }
    yield { marker, at };
    at += 2 + Math.max(2, bytes.readUInt16BE(at + 2));
  }
}

function jpegFrame(bytes: Buffer): JpegFrame | null {
  let frame: (PictureShape & { marker: number; colours: number }) | null = null;
  for (const { marker, at } of jpegSegments(bytes)) {
    if (frame === null) {
      if (marker >= 0xc0 && marker <= 0xcf && !NO_FRAME.has(marker)) {
        frame = {
          marker,
          width: bytes.readUInt16BE(at + 7),
          height: bytes.readUInt16BE(at + 5),
          colours: bytes[at + 9] ?? 0,
        };
      }
    } else if (marker === START_OF_A_SCAN) {
      const coloursOfTheScan = bytes[at + 4] ?? 0;
      return {
        ...frame,
        comesInManyScans:
          FRAMES_WITH_MANY_SCANS.has(frame.marker) ||
          coloursOfTheScan < frame.colours,
      };
    }
  }
  return frame && { ...frame, comesInManyScans: true };
}

const WEBP_ANIMATION_FLAG = 0x02;

function webpShape(bytes: Buffer): PictureShape | null {
  if (bytes.length < 30) return null;
  const first = bytes.toString("latin1", 12, 16);
  if (first === "VP8X") {
    const isAnimated = (bytes.readUInt8(20) & WEBP_ANIMATION_FLAG) !== 0;
    if (isAnimated) return null;
    return {
      width: bytes.readUIntLE(24, 3) + 1,
      height: bytes.readUIntLE(27, 3) + 1,
    };
  }
  if (first === "VP8 ") {
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  }
  if (first === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

function storedShape(bytes: Buffer, mimeType: string): PictureShape | null {
  switch (mimeType) {
    case "image/jpeg": {
      const frame = jpegFrame(bytes);
      return frame && { width: frame.width, height: frame.height };
    }
    case "image/png":
      return bytes.length < 24
        ? null
        : { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    case "image/gif":
      return bytes.length < 10
        ? null
        : { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
    case "image/webp":
      return webpShape(bytes);
    case "image/bmp":
      return bytes.length < 26
        ? null
        : {
            width: Math.abs(bytes.readInt32LE(18)),
            height: Math.abs(bytes.readInt32LE(22)),
          };
    default:
      return null;
  }
}

export function readPictureShape(
  bytes: Uint8Array,
  detectedMimeType: string,
): PictureShape | null {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shape = storedShape(source, detectedMimeType);
  if (shape === null || shape.width < 1 || shape.height < 1) return null;
  if (shape.width * shape.height > MAX_PICTURE_POINTS) return null;
  const rotation =
    detectedMimeType === "image/jpeg" ? readPhotoRotation(source) : null;
  return rotation !== null && rotation >= 5
    ? { width: shape.height, height: shape.width }
    : shape;
}

const PICTURE_PROCESS_BYTES = 85_000_000;
const COPIES_OF_A_PICTURE_FILE = 2;
const BYTES_OF_A_POINT = { photo: 3, drawing: 5, progressive: 8 } as const;

export function memoryOfPicture({
  fileBytes,
  points,
  kind,
}: {
  readonly fileBytes: number;
  readonly points: number;
  readonly kind: keyof typeof BYTES_OF_A_POINT;
}): number {
  return (
    PICTURE_PROCESS_BYTES +
    fileBytes * COPIES_OF_A_PICTURE_FILE +
    points * BYTES_OF_A_POINT[kind]
  );
}

export function kindOfPicture(
  detectedMimeType: string,
  bytes?: Uint8Array,
): keyof typeof BYTES_OF_A_POINT {
  if (detectedMimeType !== "image/jpeg") return "drawing";
  const frame =
    bytes === undefined
      ? null
      : jpegFrame(
          Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        );
  return frame?.comesInManyScans === true ? "progressive" : "photo";
}
