import { createHash } from "node:crypto";
import { computeSha256Hex } from "@nech/auth";
import {
  extractBoundedUtf8Preview,
  MAX_ARTEFACT_PREVIEW_BYTES,
  StorageUnavailable,
} from "@nech/domain";
import { Effect } from "effect";
import type { ArtefactObjectStoreService } from "./artefacts";

const WHOLE_FILE_BYTES = 1_048_576;
const LONGEST_DOWNLOAD_MS = 900_000;

export interface StoredFile {
  readonly storageBucket: string;
  readonly storageObjectKey: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export type StoredFileBody = Uint8Array | ReadableStream<Uint8Array>;

export type StoredText =
  | {
      readonly _tag: "Text";
      readonly text: string;
      readonly truncated: boolean;
    }
  | { readonly _tag: "NotUtf8" }
  | { readonly _tag: "Changed" };

const CHANGED = new StorageUnavailable({
  reason: "stored artefact integrity verification failed",
});

function readWhole(
  store: ArtefactObjectStoreService,
  file: StoredFile,
): Effect.Effect<Uint8Array | null, StorageUnavailable> {
  return store
    .getObject(file.storageBucket, file.storageObjectKey, WHOLE_FILE_BYTES)
    .pipe(
      Effect.map(({ bytes }) =>
        bytes.length === file.sizeBytes &&
        computeSha256Hex(bytes) === file.sha256
          ? bytes
          : null,
      ),
      Effect.mapError((error) => {
        switch (error._tag) {
          case "ObjectNotFound":
            return new StorageUnavailable({
              reason: "stored artefact blob is missing",
            });
          case "ObjectTooLarge":
            return new StorageUnavailable({
              reason: "stored artefact blob exceeds download cap",
            });
          case "ObjectAlreadyExists":
          case "StorageUnavailable":
            return new StorageUnavailable({
              reason: "stored artefact blob is unavailable",
            });
          default: {
            const unhandled: never = error;
            return unhandled;
          }
        }
      }),
    );
}

function openParts(
  store: ArtefactObjectStoreService,
  file: StoredFile,
  end?: AbortSignal,
): Effect.Effect<ReadableStream<Uint8Array>, StorageUnavailable> {
  return store.openObjectStream === undefined
    ? Effect.fail(
        new StorageUnavailable({
          reason: "stored artefact blob is unavailable",
        }),
      )
    : store.openObjectStream(
        file.storageBucket,
        file.storageObjectKey,
        file.sizeBytes,
        end,
      );
}

async function visitParts(
  parts: ReadableStream<Uint8Array>,
  visit: (part: Uint8Array) => void,
  signal: AbortSignal,
): Promise<string> {
  const hash = createHash("sha256");
  const reader = parts.getReader();
  const stop = (): void => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return hash.digest("hex");
      hash.update(value);
      visit(value);
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function isUnchanged(
  store: ArtefactObjectStoreService,
  file: StoredFile,
  visit: (part: Uint8Array) => void = () => undefined,
): Effect.Effect<boolean, StorageUnavailable> {
  return openParts(store, file).pipe(
    Effect.flatMap((parts) =>
      Effect.tryPromise({
        try: (signal) => visitParts(parts, visit, signal),
        catch: () =>
          new StorageUnavailable({
            reason: "stored artefact blob is unavailable",
          }),
      }),
    ),
    Effect.map((sha256) => sha256 === file.sha256),
  );
}

export function openStoredFile(
  store: ArtefactObjectStoreService,
  file: StoredFile,
): Effect.Effect<StoredFileBody, StorageUnavailable> {
  if (file.sizeBytes <= WHOLE_FILE_BYTES) {
    return readWhole(store, file).pipe(
      Effect.flatMap((bytes) =>
        bytes === null ? Effect.fail(CHANGED) : Effect.succeed(bytes),
      ),
    );
  }
  return isUnchanged(store, file).pipe(
    Effect.flatMap((unchanged) =>
      unchanged
        ? openParts(store, file, AbortSignal.timeout(LONGEST_DOWNLOAD_MS))
        : Effect.fail(CHANGED),
    ),
  );
}

function createTextStart() {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const start = new Uint8Array(MAX_ARTEFACT_PREVIEW_BYTES + 1);
  let filled = 0;
  let isUtf8 = true;
  const decode = (part?: Uint8Array): void => {
    if (!isUtf8) return;
    try {
      decoder.decode(part, { stream: part !== undefined });
    } catch {
      isUtf8 = false;
    }
  };
  return {
    visit: (part: Uint8Array): void => {
      decode(part);
      const more = part.subarray(0, start.length - filled);
      start.set(more, filled);
      filled += more.length;
    },
    read: (): StoredText => {
      decode();
      if (!isUtf8) return { _tag: "NotUtf8" };
      let end = MAX_ARTEFACT_PREVIEW_BYTES;
      while (((start[end] ?? 0) & 0xc0) === 0x80) end -= 1;
      return {
        _tag: "Text",
        text: new TextDecoder().decode(start.subarray(0, end)),
        truncated: true,
      };
    },
  };
}

export function readStoredText(
  store: ArtefactObjectStoreService,
  file: StoredFile,
): Effect.Effect<StoredText, StorageUnavailable> {
  if (file.sizeBytes <= WHOLE_FILE_BYTES) {
    return readWhole(store, file).pipe(
      Effect.map((bytes): StoredText => {
        if (bytes === null) return { _tag: "Changed" };
        const preview = extractBoundedUtf8Preview(bytes);
        return preview.ok
          ? {
              _tag: "Text",
              text: preview.value.content,
              truncated: preview.value.truncated,
            }
          : { _tag: "NotUtf8" };
      }),
    );
  }
  return Effect.suspend(() => {
    const start = createTextStart();
    return isUnchanged(store, file, start.visit).pipe(
      Effect.map((unchanged): StoredText =>
        unchanged ? start.read() : { _tag: "Changed" },
      ),
    );
  });
}
