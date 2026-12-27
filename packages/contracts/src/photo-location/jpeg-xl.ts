import {
  numberAt,
  type PhotoReader,
  type Read,
  text,
  unreadable,
} from "./reader";
import { hasGps } from "./tiff";
import { inMetadata } from "./metadata";

export function* inJpegXl(reader: PhotoReader): Read<boolean> {
  for (let at = 12; at < reader.size;) {
    reader.marker();
    const head = yield* reader.read(at, 8);
    const length = numberAt(head, 0, 4);
    const type = text(head.subarray(4));
    const from = at + (length === 1 ? 16 : 8);
    const end =
      length === 0
        ? reader.size
        : at +
          (length === 1
            ? numberAt(yield* reader.read(at + 8, 8), 0, 8)
            : length);
    if (end < from || end > reader.size) throw unreadable;
    if (type === "brob") throw unreadable;
    if (type === "Exif") {
      const offset = numberAt(yield* reader.read(from, 4, end), 0, 4);
      const start = from + 4 + offset;
      if (yield* hasGps(reader, start, end)) return true;
      if (yield* inMetadata(reader, start, end)) return true;
    }
    if (
      (type === "xml " || type === "jumb") &&
      (yield* inMetadata(reader, from, end))
    )
      return true;
    at = end;
  }
  return false;
}
