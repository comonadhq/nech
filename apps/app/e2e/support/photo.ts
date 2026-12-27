import type { Page } from "@playwright/test";

export const PLACE_MARK = Buffer.from([
  0x87, 0xd6, 0x12, 0x00, 0x10, 0x27, 0x00, 0x00,
]);

function withPlaceAndRotation(jpeg: Buffer): Buffer {
  const tiff = Buffer.alloc(92);
  tiff.write("II*\0", 0, "latin1");
  tiff.writeUInt32LE(8, 4);
  const entry = (
    at: number,
    tag: number,
    type: number,
    count: number,
    value: number,
  ) => {
    tiff.writeUInt16LE(tag, at);
    tiff.writeUInt16LE(type, at + 2);
    tiff.writeUInt32LE(count, at + 4);
    tiff.writeUInt32LE(value, at + 8);
  };
  tiff.writeUInt16LE(2, 8);
  entry(10, 0x0112, 3, 1, 6);
  entry(22, 0x8825, 4, 1, 38);
  tiff.writeUInt16LE(2, 38);
  entry(40, 1, 2, 2, "N".charCodeAt(0));
  entry(52, 2, 5, 3, 68);
  for (const [index, value] of [51, 1, 30, 1].entries())
    tiff.writeUInt32LE(value, 68 + index * 4);
  PLACE_MARK.copy(tiff, 84);
  const notes = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(notes.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, notes, jpeg.subarray(2)]);
}

export async function photoOf(
  page: Page,
  width: number,
  height: number,
): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([w = 1, h = 1]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext("2d");
      if (context === null) throw new Error("no canvas");
      context.fillStyle = "seagreen";
      context.fillRect(0, 0, w, h);
      const noise = context.createImageData(w, Math.floor(h / 3));
      for (let at = 0; at < noise.data.length; at += 1)
        noise.data[at] = at % 4 === 3 ? 255 : Math.random() * 255;
      context.putImageData(noise, 0, 0);
      return canvas.toDataURL("image/jpeg", 1).split(",")[1] ?? "";
    },
    [width, height],
  );
  return withPlaceAndRotation(Buffer.from(base64, "base64"));
}
