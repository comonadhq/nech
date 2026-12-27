export function tiff(withPosition: boolean, little = true) {
  const entries = withPosition ? 10 : 9;
  const gps = 8 + 2 + entries * 12 + 4;
  const pixel = gps + (withPosition ? 42 : 0);
  const bytes = new Uint8Array(pixel + 1);
  const view = new DataView(bytes.buffer);
  const short = (at: number, value: number) =>
    view.setUint16(at, value, little);
  const long = (at: number, value: number) => view.setUint32(at, value, little);
  let row = 10;
  const tag = (id: number, type: number, count: number, value: number) => {
    short(row, id);
    short(row + 2, type);
    long(row + 4, count);
    (type === 3 ? short : long)(row + 8, value);
    row += 12;
  };
  short(0, little ? 0x4949 : 0x4d4d);
  short(2, 42);
  long(4, 8);
  short(8, entries);
  tag(256, 3, 1, 1);
  tag(257, 3, 1, 1);
  tag(258, 3, 1, 8);
  tag(259, 3, 1, 1);
  tag(262, 3, 1, 1);
  tag(273, 4, 1, pixel);
  tag(277, 3, 1, 1);
  tag(278, 4, 1, 1);
  tag(279, 4, 1, 1);
  if (withPosition) {
    tag(0x8825, 4, 1, gps);
    short(gps, 1);
    row = gps + 2;
    tag(2, 5, 3, gps + 18);
    long(gps + 18, 42);
    for (const denominator of [22, 30, 38]) long(gps + denominator, 1);
  }
  bytes[pixel] = 87;
  return bytes;
}

export const compressed = Uint8Array.of(
  0,
  0,
  0,
  12,
  74,
  88,
  76,
  32,
  13,
  10,
  135,
  10,
  0,
  0,
  0,
  13,
  98,
  114,
  111,
  98,
  69,
  120,
  105,
  102,
  6,
);
