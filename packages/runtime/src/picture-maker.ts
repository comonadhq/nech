import {
  spawn,
  type ChildProcess,
  type ChildProcessByStdio,
} from "node:child_process";
import { Readable, Writable } from "node:stream";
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
import type { Result } from "@nech/auth";
import { Effect, Layer } from "effect";
import { memoryShares, type MemoryShares } from "./memory-shares";
import { LIMITS_REFUSED_CODE } from "./limits-refused-code";

const CHILD = fileURLToPath(new URL("./picture-child.ts", import.meta.url));
const PICTURE_TIMEOUT_MS = 10_000;
const MAX_MADE_PICTURE_BYTES = 8_000_000;
const MAX_REMEMBERED_BYTES = 48_000_000;

type ChildProcessWithPipes = ChildProcessByStdio<Writable, Readable, null>;
type Drawn =
  | { readonly kind: "picture"; readonly bytes: Uint8Array }
  | { readonly kind: "refused" }
  | { readonly kind: "no_limits" }
  | { readonly kind: "stopped" };

const hasPipes = (child: ChildProcess): child is ChildProcessWithPipes =>
  child.stdin instanceof Writable && child.stdout instanceof Readable;

function drawInChild(
  script: string,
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
        script,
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
    child.on("error", () => resolve({ kind: "stopped" }));
    if (!hasPipes(child)) return;
    const parts: Buffer[] = [];
    let length = 0;
    child.stdout.on("data", (part: Buffer) => {
      length += part.length;
      if (length > MAX_MADE_PICTURE_BYTES) child.kill("SIGKILL");
      else parts.push(part);
    });
    child.stdin.on("error", () => child.kill("SIGKILL"));
    child.on("close", (code) => {
      if (code === null || length > MAX_MADE_PICTURE_BYTES)
        resolve({ kind: "stopped" });
      else if (code === LIMITS_REFUSED_CODE) resolve({ kind: "no_limits" });
      else if (code !== 0 || length === 0) resolve({ kind: "refused" });
      else resolve({ kind: "picture", bytes: Buffer.concat(parts) });
    });
    child.stdin.end(bytes);
  });
}

const FIRST_PICTURE = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export async function drawFirstPicture(
  child: string = CHILD,
): Promise<Result<null, string>> {
  const drawn = await drawInChild(
    child,
    FIRST_PICTURE,
    { longestSide: 1, maxBytes: null },
    { width: 1, height: 1 },
    PICTURE_TIMEOUT_MS,
    new AbortController().signal,
  );
  switch (drawn.kind) {
    case "picture":
      return { ok: true, value: null };
    case "no_limits":
      return {
        ok: false,
        error: "The kernel refused the limits of the picture process.",
      };
    case "refused":
      return {
        ok: false,
        error: "The picture process could not read the built-in picture.",
      };
    case "stopped":
      return {
        ok: false,
        error: "The picture process stopped before its first picture.",
      };
    default: {
      const unhandled: never = drawn;
      return unhandled;
    }
  }
}

export function createPictureMaker({
  child = CHILD,
  maxRememberedBytes = MAX_REMEMBERED_BYTES,
  timeoutMs = PICTURE_TIMEOUT_MS,
  shares = memoryShares,
}: {
  readonly child?: string;
  readonly maxRememberedBytes?: number;
  readonly timeoutMs?: number;
  readonly shares?: MemoryShares;
} = {}): PictureMakerService {
  const pictures = new Map<string, Uint8Array>();
  let rememberedBytes = 0;

  const remember = (key: string, picture: Uint8Array): void => {
    if (pictures.has(key)) return;
    pictures.set(key, picture);
    rememberedBytes += picture.length;
    for (const [oldKey, old] of pictures) {
      if (rememberedBytes <= maxRememberedBytes) return;
      pictures.delete(oldKey);
      rememberedBytes -= old.length;
    }
  };

  return {
    withMemory: <A, E, R>(bytes: number, work: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const gone = new AbortController();
          return { gone, taken: shares.take(bytes, gone.signal) };
        }),
        ({ taken }) =>
          Effect.promise(() => taken).pipe(
            Effect.flatMap(
              (share): Effect.Effect<A, E | StorageUnavailable, R> =>
                share === null
                  ? Effect.fail(
                      new StorageUnavailable({
                        reason: "the API works on other files at this moment",
                      }),
                    )
                  : work,
            ),
          ),
        ({ gone, taken }) =>
          Effect.promise(async () => {
            gone.abort();
            (await taken)?.release();
          }),
      ),
    find: (key) => {
      const picture = pictures.get(key);
      if (picture === undefined) return undefined;
      pictures.delete(key);
      pictures.set(key, picture);
      return picture;
    },
    make: ({ key, bytes, form, shape }) =>
      Effect.promise((signal) =>
        drawInChild(child, bytes, form, shape, timeoutMs, signal),
      ).pipe(
        Effect.flatMap((drawn): Effect.Effect<Uint8Array, PictureFailure> => {
          switch (drawn.kind) {
            case "picture":
              return Effect.sync(() => {
                remember(key, drawn.bytes);
                return drawn.bytes;
              });
            case "refused":
              return Effect.fail(
                new ArtefactNotAPicture({
                  reason: "Nech cannot show this file as a picture",
                }),
              );
            case "no_limits":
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
