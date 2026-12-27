import {
  numberAt,
  type PhotoReader,
  type Read,
  text,
  unreadable,
} from "./reader";

const GPS = 0x8825;
const SUB_DIRECTORIES = 0x014a;
const POINTERS = new Set([GPS, SUB_DIRECTORIES, 0x8769, 0xa005]);
const COORDINATES = new Set([2, 4, 0x14, 0x16]);
const HEADERS = [
  "II*\0",
  "MM\0*",
  "II+\0",
  "MM\0+",
  "IIRO\x08\0\0\0",
  "IIRS\x08\0\0\0",
  "MMOR\0\0\0\x08",
  "IIU\0",
];
export const isTiff = (header: string) =>
  HEADERS.some((start) => header.startsWith(start));

interface Directory {
  readonly offset: number;
  readonly gps: boolean;
  readonly leaving?: true;
}

export function* hasGps(
  reader: PhotoReader,
  base: number,
  limit: number,
  gps = false,
): Read<boolean> {
  const header = text(yield* reader.read(base, 8, limit));
  if (!isTiff(header)) throw unreadable;
  const little = header[0] === "I";
  const big = header.startsWith("II+") || header.startsWith("MM\0+");
  const width = big ? 8 : 4;
  const headerSize = big ? 16 : 8;
  const countSize = big ? 8 : 2;
  const rowSize = big ? 20 : 12;
  const read = (from: number, length: number) =>
    reader.read(base + from, length, limit);
  const value = (bytes: Uint8Array, at: number, size = width) =>
    numberAt(bytes, at, size, little);
  if (big && header.slice(4) !== (little ? "\x08\0\0\0" : "\0\x08\0\0"))
    throw unreadable;
  const first = value(yield* read(headerSize - width, width), 0);
  const todo: Directory[] = [{ offset: first, gps }];
  const visiting = new Set<number>();
  const done = new Set<number>();
  for (let item = todo.pop(); item !== undefined; item = todo.pop()) {
    const { offset, gps } = item;
    if (offset < headerSize) throw unreadable;
    const id = gps ? -offset : offset;
    if (item.leaving) {
      visiting.delete(id);
      done.add(id);
      continue;
    }
    if (visiting.has(id)) throw unreadable;
    if (done.has(id)) continue;
    visiting.add(id);
    todo.push({ ...item, leaving: true });
    const count = value(yield* read(offset, countSize), 0, countSize);
    reader.directory(count);
    const end = count * rowSize;
    const rows = yield* read(offset + countSize, end + width);
    const next = value(rows, end);
    if (next !== 0) todo.push({ offset: next, gps });
    for (let row = 0; row < end; row += rowSize) {
      const tag = value(rows, row, 2);
      if (!(gps ? COORDINATES : POINTERS).has(tag)) continue;
      const type = value(rows, row + 2, 2);
      const amount = value(rows, row + 4);
      const at = row + 4 + width;
      if (gps) {
        if ((type !== 5 && type !== 10) || amount !== 3) throw unreadable;
        const coordinates = yield* read(value(rows, at), 24);
        for (const part of [4, 12, 20])
          if (value(coordinates, part, 4) === 0) throw unreadable;
        return true;
      }
      const pointerSize =
        type === 4 || type === 13 ? 4 : type === 16 || type === 18 ? 8 : 0;
      if (
        !pointerSize ||
        amount < 1 ||
        amount > (tag === SUB_DIRECTORIES ? 64 : 1)
      )
        throw unreadable;
      const length = pointerSize * amount;
      const pointers =
        length <= width
          ? rows.subarray(at, at + length)
          : yield* read(value(rows, at), length);
      for (let i = 0; i < length; i += pointerSize) {
        const to = value(pointers, i, pointerSize);
        if (to !== 0) todo.push({ offset: to, gps: tag === GPS });
      }
      if (todo.length > 2000) throw unreadable;
    }
  }
  return false;
}
