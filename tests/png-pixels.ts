import { inflateSync } from "node:zlib";

const PNG_SIGNATURE = "89504e470d0a1a0a";
const RGBA_BYTES = 4;
const EIGHT_BIT_RGBA = "0806";

export interface PngPixels {
  readonly width: number;
  readonly height: number;
  readonly colorAt: (x: number, y: number) => string;
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

function predict(
  filter: number,
  left: number,
  up: number,
  upLeft: number,
): number {
  switch (filter) {
    case 0:
      return 0;
    case 1:
      return left;
    case 2:
      return up;
    case 3:
      return Math.floor((left + up) / 2);
    case 4:
      return paeth(left, up, upLeft);
    default:
      throw new Error(`unknown PNG filter ${filter}`);
  }
}

export function decodePngPixels(bytes: Uint8Array): PngPixels {
  const png = Buffer.from(bytes);
  if (png.subarray(0, 8).toString("hex") !== PNG_SIGNATURE)
    throw new Error("expected a PNG signature");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (png.subarray(24, 26).toString("hex") !== EIGHT_BIT_RGBA)
    throw new Error("expected 8-bit RGBA");

  const data: Buffer[] = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const filtered = inflateSync(Buffer.concat(data));

  const stride = width * RGBA_BYTES;
  const pixels = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row += 1) {
    const source = row * (stride + 1);
    const target = row * stride;
    const filter = filtered.readUInt8(source);
    for (let column = 0; column < stride; column += 1) {
      const hasLeft = column >= RGBA_BYTES;
      const left = hasLeft ? pixels.readUInt8(target + column - RGBA_BYTES) : 0;
      const up = row > 0 ? pixels.readUInt8(target + column - stride) : 0;
      const upLeft =
        hasLeft && row > 0
          ? pixels.readUInt8(target + column - stride - RGBA_BYTES)
          : 0;
      const value =
        filtered.readUInt8(source + 1 + column) +
        predict(filter, left, up, upLeft);
      pixels.writeUInt8(value % 256, target + column);
    }
  }

  return {
    width,
    height,
    colorAt: (x, y) => {
      const at = y * stride + x * RGBA_BYTES;
      return `#${pixels.toString("hex", at, at + RGBA_BYTES)}`;
    },
  };
}
