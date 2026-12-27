export const latin1 = (value: string) => Buffer.from(value, "latin1");
export const u16 = (value: number) => Buffer.from([value >> 8, value & 0xff]);
export const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
export const PLACE = "51.5074N 0.1278W";

export function exifTiff(orientation: number | null): Buffer {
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

export const box = (type: string, ...body: readonly Buffer[]) => {
  const content = Buffer.concat([...body]);
  return Buffer.concat([u32(content.length + 8), latin1(type), content]);
};
export const VERSION_0 = Buffer.alloc(4);
export const VERSION_2 = Buffer.from([2, 0, 0, 0]);

export function phonePhoto({
  brands = "heic\0\0\0\0mif1heic",
  pixels = latin1("pixels of the photo"),
}: { readonly brands?: string; readonly pixels?: Buffer } = {}): {
  bytes: Buffer;
  exifAt: number;
  exif: Buffer;
} {
  const exif = Buffer.concat([u32(6), latin1("Exif\0\0"), exifTiff(6)]);
  const item = (id: number, type: string, more = "") =>
    box("infe", VERSION_2, u16(id), u16(0), latin1(type), latin1(`\0${more}`));
  const head = (exifAt: number) =>
    Buffer.concat([
      box("ftyp", latin1(brands)),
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
