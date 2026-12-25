import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  PictureMaker,
  type PictureFailure,
  type PictureMakerService,
} from "@nech/application";
import {
  ArtefactNotAPicture,
  StorageUnavailable,
  type PictureForm,
  type PictureShape,
} from "@nech/domain";
import { Effect, Layer } from "effect";

const CHILD = fileURLToPath(new URL("./picture-child.ts", import.meta.url));
const PICTURE_TIMEOUT_MS = 10_000;
const MAX_MADE_PICTURE_BYTES = 8_000_000;
const MAX_REMEMBERED_BYTES = 48_000_000;

type Drawn =
  | { readonly kind: "picture"; readonly bytes: Uint8Array }
  | { readonly kind: "refused" }
  | { readonly kind: "stopped" };

function drawInChild(
  bytes: Uint8Array,
  { longestSide, maxBytes }: PictureForm,
  shape: PictureShape,
  timeout: number,
  signal: AbortSignal,
): Promise<Drawn> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        CHILD,
        String(longestSide),
        String(shape.width * shape.height),
        String(maxBytes ?? MAX_MADE_PICTURE_BYTES),
      ],
      {
        env: { NODE_ENV: "production" },
        signal,
        timeout,
        killSignal: "SIGKILL",
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    const parts: Buffer[] = [];
    let length = 0;
    child.stdout.on("data", (part: Buffer) => {
      length += part.length;
      if (length > MAX_MADE_PICTURE_BYTES) child.kill("SIGKILL");
      else parts.push(part);
    });
    child.stdin.on("error", () => child.kill("SIGKILL"));
    child.on("error", () => resolve({ kind: "stopped" }));
    child.on("close", (code) => {
      if (code === null) resolve({ kind: "stopped" });
      else if (code !== 0 || length === 0) resolve({ kind: "refused" });
      else resolve({ kind: "picture", bytes: Buffer.concat(parts) });
    });
    child.stdin.end(bytes);
  });
}

export function createPictureMaker({
  maxRememberedBytes = MAX_REMEMBERED_BYTES,
  timeoutMs = PICTURE_TIMEOUT_MS,
} = {}): PictureMakerService {
  const pictures = new Map<string, Uint8Array>();
  let rememberedBytes = 0;

  const remember = (tag: string, picture: Uint8Array): void => {
    if (pictures.has(tag)) return;
    pictures.set(tag, picture);
    rememberedBytes += picture.length;
    for (const [oldTag, old] of pictures) {
      if (rememberedBytes <= maxRememberedBytes) return;
      pictures.delete(oldTag);
      rememberedBytes -= old.length;
    }
  };

  return {
    find: (tag) => {
      const picture = pictures.get(tag);
      if (picture === undefined) return undefined;
      pictures.delete(tag);
      pictures.set(tag, picture);
      return picture;
    },
    make: ({ tag, bytes, form, shape }) =>
      Effect.promise((signal) =>
        drawInChild(bytes, form, shape, timeoutMs, signal),
      ).pipe(
        Effect.flatMap((drawn): Effect.Effect<Uint8Array, PictureFailure> => {
          switch (drawn.kind) {
            case "picture":
              return Effect.sync(() => {
                remember(tag, drawn.bytes);
                return drawn.bytes;
              });
            case "refused":
              return Effect.fail(
                new ArtefactNotAPicture({
                  reason: "Nech cannot show this file as a picture",
                }),
              );
            case "stopped":
              return Effect.fail(
                new StorageUnavailable({
                  reason: "the process that makes the picture stopped",
                }),
              );
            default: {
              const unhandled: never = drawn;
              return unhandled;
            }
          }
        }),
      ),
  };
}

export const PictureMakerLive: Layer.Layer<PictureMaker> = Layer.sync(
  PictureMaker,
  () => createPictureMaker(),
);
