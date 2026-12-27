import {
  numberAt,
  type PhotoReader,
  type Read,
  text,
  unreadable,
} from "./reader";
import { hasGps } from "./tiff";

const WINDOW = 1024 * 1024;
const OVERLAP = 128;
const SIGNS = [
  "Exif\0\0",
  "CMT1",
  "CMT4",
  "8BIM\x04\x22",
  "\0TTW",
  "GPSLat",
  "GPSLon",
  "GPSDestLat",
  "GPSDestLon",
  "GpsLat",
  "GpsLon",
  "GPSCoordinates",
  "G\0P\0S\0L",
  "G\0p\0s\0L",
  "G\0P\0S\0D",
  "G\0\0\0P\0\0\0S",
  "MGK8BIM0000",
  "C2PA_GIF",
  "!\xff\x0bXMP DataXMP",
];
const firstPair = new Map<number, string[]>();
for (const sign of SIGNS) {
  const pair = sign.charCodeAt(0) * 256 + sign.charCodeAt(1);
  const group = firstPair.get(pair) ?? [];
  group.push(sign);
  firstPair.set(pair, group);
}
const possible = new Uint8Array(65536);
for (const key of firstPair.keys()) possible[key] = 1;

function marksIn(reader: PhotoReader, bytes: Uint8Array, length: number) {
  const hits: { at: number; sign: string }[] = [];
  const end = Math.min(length, bytes.length - 1);
  for (let at = 0; at < end; at++) {
    const pair = (bytes[at] ?? 0) * 256 + (bytes[at + 1] ?? 0);
    if (!possible[pair]) continue;
    for (const sign of firstPair.get(pair) ?? []) {
      let part = 2;
      while (part < sign.length && bytes[at + part] === sign.charCodeAt(part))
        part++;
      if (part === sign.length) {
        reader.marker();
        hits.push({ at, sign });
      }
    }
  }
  return hits;
}

const POSITION = /^(?:gps(?:dest)?(?:latitude|longitude)|gpscoordinates)\b/i;
function inText(value: string) {
  const match = POSITION.exec(value);
  if (!match) return false;
  const rest = value.slice(match[0].length);
  if (/^\s*(?:=\s*["']|>)\s*[-+]?\d/.test(rest)) return true;
  if (/^\s*(?:=\s*["']\s*["']|>\s*<\/|\/>)/.test(rest)) return false;
  if (/^\s*[=>]/.test(rest)) throw unreadable;
  return false;
}

function hasAdobeTrailer(bytes: Uint8Array) {
  for (let at = 0; at + 258 <= bytes.length; at++) {
    if (bytes[at] !== 1 || bytes[at + 1] !== 255) continue;
    let i = 1;
    while (i <= 256 && bytes[at + i] === 256 - i) i++;
    if (i === 257 && bytes[at + i] === 0) return true;
  }
  return false;
}

function hasGifLocation(reader: PhotoReader, bytes: Uint8Array) {
  // Adobe packets end with a fixed trailer. Without it, even "<" can be a block length.
  if (hasAdobeTrailer(bytes)) return false;
  const joined = new Uint8Array(bytes.length);
  let at = 0,
    used = 0;
  while (at < bytes.length) {
    const length = bytes[at++] ?? 0;
    if (!length) {
      const value = joined.subarray(0, used);
      for (const { at: pos, sign } of marksIn(reader, value, value.length)) {
        if (sign.includes("\0")) throw unreadable;
        if (inText(text(value.subarray(pos, pos + OVERLAP)))) return true;
      }
      return false;
    }
    if (at + length > bytes.length) throw unreadable;
    joined.set(bytes.subarray(at, at + length), used);
    used += length;
    at += length;
  }
  throw unreadable;
}

export function* inMetadata(
  reader: PhotoReader,
  from: number,
  end: number,
  cr3 = false,
): Read<boolean> {
  for (let start = from; start < end; start += WINDOW) {
    const bytes = yield* reader.read(
      start,
      Math.min(WINDOW + OVERLAP, end - start),
      end,
    );
    for (const { at, sign } of marksIn(reader, bytes, WINDOW)) {
      const pos = start + at;
      const after = pos + sign.length;
      switch (sign) {
        case "Exif\0\0": {
          let limit = end;
          if (pos >= from + 4) {
            const prefix = yield* reader.read(pos - 4, 4, end);
            if (prefix[0] === 0xff && prefix[1] === 0xe1)
              limit = pos - 2 + numberAt(prefix, 2, 2);
          }
          if (limit > end) throw unreadable;
          if (yield* hasGps(reader, after, limit)) return true;
          break;
        }
        case "CMT1":
        case "CMT4": {
          if (!cr3) break;
          const size = numberAt(yield* reader.read(pos - 4, 4), 0, 4);
          const limit = pos - 4 + size;
          if (limit > end) throw unreadable;
          if (yield* hasGps(reader, after, limit, sign === "CMT4")) return true;
          break;
        }
        case "\0TTW":
        case "8BIM\x04\x22": {
          let sizeAt = after;
          if (sign !== "\0TTW") {
            const [length = 0] = yield* reader.read(after, 1, end);
            sizeAt += 2 + (length & ~1);
          }
          const length = numberAt(yield* reader.read(sizeAt, 4, end), 0, 4);
          const header = sizeAt + 4;
          if (header + length > end) throw unreadable;
          if (yield* hasGps(reader, header, header + length)) return true;
          break;
        }
        case "!\xff\x0bXMP DataXMP": {
          const packet = yield* reader.read(
            after,
            Math.min(WINDOW, end - after),
          );
          if (hasGifLocation(reader, packet)) return true;
          break;
        }
        case "MGK8BIM0000":
        case "C2PA_GIF":
          throw unreadable;
        default: {
          if (sign.includes("\0")) throw unreadable;
          if (inText(text(bytes.subarray(at, at + OVERLAP)))) return true;
        }
      }
    }
  }
  return false;
}
