import type { ChosenFile } from "./chosen-files";

const SHOWN_TYPES = /^image\/(jpeg|png|webp|gif|bmp|svg\+xml)$/i;
const ENDING_OF_IPHONE = /\.hei[cf]$/i;
const LONGEST_SIDE = 3_000;
const JPEG_QUALITY = 0.85;

export type NamedFile = Pick<ChosenFile, "file" | "name">;

export function needsJpeg({ file, name }: NamedFile): boolean {
  return file.type === ""
    ? ENDING_OF_IPHONE.test(name)
    : file.type.startsWith("image/") && !SHOWN_TYPES.test(file.type);
}

export function jpegNameOf(name: string): string {
  return `${name.replace(/\.[^.]+$/, "") || "picture"}.jpg`;
}

export function fitSides(
  width: number,
  height: number,
): { readonly width: number; readonly height: number } {
  const share = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * share)),
    height: Math.max(1, Math.round(height * share)),
  };
}

export async function drawAsJpeg(file: File): Promise<Blob | null> {
  const address = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = address;
    await image.decode();
    const canvas = document.createElement("canvas");
    const sides = fitSides(image.naturalWidth, image.naturalHeight);
    canvas.width = sides.width;
    canvas.height = sides.height;
    const context = canvas.getContext("2d");
    if (context === null) return null;
    context.fillStyle = "white";
    context.fillRect(0, 0, sides.width, sides.height);
    context.drawImage(image, 0, 0, sides.width, sides.height);
    return await new Promise((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY);
    });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(address);
  }
}

export async function toShownPicture(
  chosen: NamedFile,
  draw: (file: File) => Promise<Blob | null> = drawAsJpeg,
): Promise<NamedFile> {
  if (!needsJpeg(chosen)) return chosen;
  const jpeg = await draw(chosen.file);
  if (jpeg === null || jpeg.type !== "image/jpeg") return chosen;
  const name = jpegNameOf(chosen.name);
  return { name, file: new File([jpeg], name, { type: "image/jpeg" }) };
}
