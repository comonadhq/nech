export type Read<T> = Generator<{ from: number; end: number }, T, Uint8Array>;
export const unreadable = Symbol("unreadable metadata");

export function text(bytes: Uint8Array) {
  return String.fromCharCode(...bytes);
}

export function numberAt(
  bytes: Uint8Array,
  at: number,
  width: number,
  little = false,
) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (width === 2) return view.getUint16(at, little);
  if (width === 4) return view.getUint32(at, little);
  const value = Number(view.getBigUint64(at, little));
  if (!Number.isSafeInteger(value)) throw unreadable;
  return value;
}

// Reading ahead once for each of 1,000 TIFF directories must fit in the extra 4 MiB.
const PAGE = 4096;
export class PhotoReader {
  private page?: { from: number; end: number; bytes: Uint8Array };
  private remainingBytes: number;
  private directories = 1000;
  private entries = 50_000;
  private markers = 1000;
  constructor(readonly size: number) {
    this.remainingBytes = size + 4 * 1024 * 1024;
  }
  directory(count: number) {
    this.entries -= count;
    if (--this.directories < 0 || this.entries < 0) throw unreadable;
  }
  marker() {
    if (--this.markers < 0) throw unreadable;
  }
  *read(from: number, length: number, limit = this.size): Read<Uint8Array> {
    const end = from + length;
    if (from < 0 || length < 0 || end > limit || limit > this.size)
      throw unreadable;
    const page = this.page;
    if (page && from >= page.from && end <= page.end)
      return page.bytes.subarray(from - page.from, end - page.from);
    const rangeEnd =
      length < PAGE && from > 0 ? Math.min(this.size, from + PAGE) : end;
    this.remainingBytes -= rangeEnd - from;
    if (this.remainingBytes < 0) throw unreadable;
    const bytes = yield { from, end: rangeEnd };
    if (bytes.length !== rangeEnd - from) throw unreadable;
    if (bytes.length <= PAGE) this.page = { from, end: rangeEnd, bytes };
    return bytes.subarray(0, length);
  }
}
