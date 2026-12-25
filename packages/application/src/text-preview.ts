import { computeSha256Hex } from "@nech/auth";
import {
  extractBoundedUtf8Preview,
  MAX_ARTEFACT_PREVIEW_BYTES,
  MAX_ARTEFACT_UPLOAD_BYTES,
} from "@nech/domain";
import { Effect, Semaphore } from "effect";
import type {
  ArtefactObjectStoreService,
  ResolvedArtefactDownload,
} from "./artefacts";

const TEXTS_AT_THE_SAME_TIME = 2;

export type TextPreview =
  | {
      readonly _tag: "Text";
      readonly text: string;
      readonly truncated: boolean;
    }
  | { readonly _tag: "NotUtf8" }
  | { readonly _tag: "ChangedInStorage" }
  | { readonly _tag: "StorageDoesNotAnswer" };

export function createTextPreviews(
  objectStore: ArtefactObjectStoreService,
): (resolved: ResolvedArtefactDownload) => Effect.Effect<TextPreview> {
  const places = Semaphore.makeUnsafe(TEXTS_AT_THE_SAME_TIME);
  return (resolved) =>
    objectStore
      .getObject(
        resolved.storageBucket,
        resolved.storageObjectKey,
        MAX_ARTEFACT_UPLOAD_BYTES,
      )
      .pipe(
        Effect.map(({ bytes }): TextPreview => {
          if (
            bytes.length !== resolved.sizeBytes ||
            computeSha256Hex(bytes) !== resolved.sha256
          ) {
            return { _tag: "ChangedInStorage" };
          }
          const preview = extractBoundedUtf8Preview(
            bytes,
            MAX_ARTEFACT_PREVIEW_BYTES,
          );
          return preview.ok
            ? {
                _tag: "Text",
                text: preview.value.content,
                truncated: preview.value.truncated,
              }
            : { _tag: "NotUtf8" };
        }),
        Effect.catch(() =>
          Effect.succeed<TextPreview>({ _tag: "StorageDoesNotAnswer" }),
        ),
        places.withPermits(1),
      );
}
