import type { ChosenFile } from "./chosen-files";
import {
  APP_UPLOAD_MAX_BYTES,
  CHAT_FILE_MAX_BYTES,
  drawingWords,
  keptPlaceWords,
  limitWords,
} from "./file-words";

const SHOWN_TYPES = /^image\/(jpeg|png|webp|gif|bmp|svg\+xml)$/i;
const KEPT_TYPES = /^image\/(gif|svg\+xml)$/i;
const ENDING_OF_IPHONE = /\.hei[cf]$/i;
const SVG = "image/svg+xml";
const TYPES_THAT_LOSE_THE_PLACE = /^image\/(jpe?g|png|webp|hei[cf]|avif)$/i;
const ENDINGS_THAT_KEEP_THE_PLACE =
  /\.(gif|tiff?|bmp|jxl|dng|cr[23]|crw|nef|nrw|arw|srf|sr2|raf|orf|rw2|rwl|pef|srw|x3f|3fr|iiq|erf|kdc|dcr|mrw|raw|gpr|fff|mef|mos)$/i;
const LARGEST_DRAWN_BYTES = 60_000_000;
const LONGEST_SIDE = 3_000;
const JPEG_QUALITY = 0.85;

export type NamedFile = Pick<ChosenFile, "file" | "name">;
export type JpegReason = "format" | "size";

function isPicture({ file, name }: NamedFile): boolean {
  return file.type === ""
    ? ENDING_OF_IPHONE.test(name)
    : file.type.startsWith("image/") && !KEPT_TYPES.test(file.type);
}

export function jpegReasonOf(chosen: NamedFile): JpegReason | null {
  const { size, type } = chosen.file;
  if (!isPicture(chosen) || size > LARGEST_DRAWN_BYTES) return null;
  if (size > APP_UPLOAD_MAX_BYTES) return "size";
  return SHOWN_TYPES.test(type) ? null : "format";
}

function isDrawing({ file, name }: NamedFile): boolean {
  return file.type === "" ? /\.svg$/i.test(name) : file.type === SVG;
}

function keepsThePlace({ file, name }: NamedFile): boolean {
  return file.type.startsWith("image/")
    ? !TYPES_THAT_LOSE_THE_PLACE.test(file.type)
    : ENDINGS_THAT_KEEP_THE_PLACE.test(name);
}

const STARTS_OF_A_TIFF: ReadonlySet<string> = new Set([
  "II*\0",
  "MM\0*",
  "II+\0",
  "MM\0+",
]);

export async function refusalOfContent(file: File): Promise<string | null> {
  if (file.size <= APP_UPLOAD_MAX_BYTES) return null;
  const start = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return STARTS_OF_A_TIFF.has(String.fromCharCode(...start))
    ? keptPlaceWords(file.size)
    : null;
}

export function refusalAsItIs(chosen: NamedFile): string | null {
  const { size } = chosen.file;
  if (size <= APP_UPLOAD_MAX_BYTES) return null;
  if (isDrawing(chosen)) return drawingWords(size);
  if (keepsThePlace(chosen)) return keptPlaceWords(size);
  return size > CHAT_FILE_MAX_BYTES ? limitWords(size) : null;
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
  if (jpegReasonOf(chosen) === null) return chosen;
  const jpeg = await draw(chosen.file);
  if (jpeg === null || jpeg.type !== "image/jpeg") return chosen;
  const name = jpegNameOf(chosen.name);
  return { name, file: new File([jpeg], name, { type: "image/jpeg" }) };
}
