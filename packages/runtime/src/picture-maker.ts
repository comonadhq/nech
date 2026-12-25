import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PictureMaker, type PictureMakerService } from "@nech/application";
import { ArtefactNotAPicture, MAX_PICTURE_POINTS } from "@nech/domain";
import { Effect, Layer } from "effect";

const CHILD = fileURLToPath(new URL("./picture-child.ts", import.meta.url));
const PICTURE_TIMEOUT_MS = 10_000;
const MAX_MADE_PICTURE_BYTES = 8_000_000;
const MAX_REMEMBERED_BYTES = 48_000_000;

function drawInChild(
  bytes: Uint8Array,
  longestSide: number,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [CHILD, String(longestSide), String(MAX_PICTURE_POINTS)],
      {
        env: { NODE_ENV: "production" },
        signal,
        timeout: PICTURE_TIMEOUT_MS,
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
    child.on("error", () => resolve(null));
    child.on("close", (code) =>
      resolve(code === 0 && length > 0 ? Buffer.concat(parts) : null),
    );
    child.stdin.end(bytes);
  });
}

export function createPictureMaker(
  maxRememberedBytes = MAX_REMEMBERED_BYTES,
): PictureMakerService {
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
    make: ({ tag, bytes, longestSide }) =>
      Effect.promise((signal) => drawInChild(bytes, longestSide, signal)).pipe(
        Effect.flatMap((picture) =>
          picture === null
            ? Effect.fail(
                new ArtefactNotAPicture({
                  reason: "Nech cannot show this file as a picture",
                }),
              )
            : Effect.sync(() => {
                remember(tag, picture);
                return picture;
              }),
        ),
      ),
  };
}

export const PictureMakerLive: Layer.Layer<PictureMaker> = Layer.sync(
  PictureMaker,
  () => createPictureMaker(),
);
