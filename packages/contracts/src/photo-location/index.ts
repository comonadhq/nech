import { PhotoReader, type Read, text, unreadable } from "./reader";
import { inJpegXl } from "./jpeg-xl";
import { inMetadata } from "./metadata";
import { hasGps, isTiff } from "./tiff";

export type PhotoLocation = "found" | "unreadable" | "none" | "other";
const NEXT = "Save it as a JPEG and send that copy.";
export function photoLocationProblem(result: PhotoLocation): string | null {
  switch (result) {
    case "found":
      return "Nech found a location in this photo and can’t remove it. " + NEXT;
    case "unreadable":
      return "Nech couldn’t check this photo for location data. " + NEXT;
    case "none":
    case "other":
      return null;
    default: {
      const unknown: never = result;
      return unknown;
    }
  }
}

function looksBinary(bytes: Uint8Array) {
  return bytes.some(
    (byte) => byte < 9 || (byte > 13 && byte < 32) || byte >= 245,
  );
}

function* check(size: number): Read<PhotoLocation> {
  const reader = new PhotoReader(size);
  try {
    const header = yield* reader.read(0, Math.min(64, size));
    const start = text(header);
    if (start.startsWith("\xff\x0a")) return "none";
    if (start.startsWith("\0\0\0\x0cJXL \r\n\x87\n"))
      return (yield* inJpegXl(reader)) ? "found" : "none";
    const binary = looksBinary(header);
    // A GIF can have 256 three-byte colours before its first application block.
    const gif =
      /^GIF8[79]a/.test(start) &&
      (binary || looksBinary(yield* reader.read(0, Math.min(1024, size))));
    const cr3 = start[0] === "\0" && start.startsWith("ftypcrx ", 4);
    const tiff = isTiff(start);
    const otherRaw =
      (/^(?:II|MM).{4}HEAP(?:CCDR|JPGM)/s.test(start) && binary) ||
      (start.startsWith("FUJIFILMCCD-RAW") && binary) ||
      start.startsWith("\0MRM") ||
      (start[0] === "\0" && start.startsWith("ARECOYK", 25)) ||
      (start.startsWith("FOVb") && binary);
    if (!tiff && !cr3 && !otherRaw && !gif) {
      if (binary && start.startsWith("FUJIFILM")) return "unreadable";
      return "other";
    }
    if (tiff && (yield* hasGps(reader, 0, size))) return "found";
    return (yield* inMetadata(reader, 0, size, cr3)) ? "found" : "none";
  } catch (error) {
    if (error !== unreadable) throw error;
    return "unreadable";
  }
}

export function photoLocation(bytes: Uint8Array): PhotoLocation {
  const work = check(bytes.length);
  let step = work.next();
  while (!step.done)
    step = work.next(bytes.subarray(step.value.from, step.value.end));
  return step.value;
}

interface PhotoFile {
  readonly size: number;
  slice(from: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}
export async function photoLocationInFile(
  file: PhotoFile,
): Promise<PhotoLocation> {
  const work = check(file.size);
  let step = work.next();
  while (!step.done) {
    const { from, end } = step.value;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.slice(from, end).arrayBuffer());
    } catch {
      return "unreadable";
    }
    step = work.next(bytes);
  }
  return step.value;
}
