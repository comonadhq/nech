import { computeSha256Hex } from "@nech/auth";
import {
  ArtefactNotAPicture,
  canShowAsPicture,
  MAX_ARTEFACT_UPLOAD_BYTES,
  PICTURE_LONGEST_SIDE,
  pictureTag,
  readPictureShape,
  StorageUnavailable,
  type PictureSize,
} from "@nech/domain";
import { Context, Effect, Semaphore } from "effect";
import type {
  ArtefactObjectStoreService,
  ResolvedArtefactDownload,
} from "./artefacts";

export interface PictureMakerService {
  readonly find: (tag: string) => Uint8Array | undefined;
  readonly make: (input: {
    readonly tag: string;
    readonly bytes: Uint8Array;
    readonly longestSide: number;
  }) => Effect.Effect<Uint8Array, ArtefactNotAPicture>;
}

export class PictureMaker extends Context.Service<
  PictureMaker,
  PictureMakerService
>()("@nech/application/PictureMaker") {}

export type ShownPicture =
  | { readonly _tag: "Unchanged"; readonly tag: string }
  | {
      readonly _tag: "Picture";
      readonly tag: string;
      readonly bytes: Uint8Array;
    };

const PICTURES_AT_THE_SAME_TIME = 4;
const LARGE_FILE_BYTES = 4_000_000;

const notAPicture = (): ArtefactNotAPicture =>
  new ArtefactNotAPicture({
    reason: "Nech cannot show this file as a picture",
  });

export function readStoredArtefact(
  objectStore: ArtefactObjectStoreService,
  resolved: ResolvedArtefactDownload,
  maxBytes: number,
): Effect.Effect<Uint8Array, StorageUnavailable> {
  return objectStore
    .getObject(resolved.storageBucket, resolved.storageObjectKey, maxBytes)
    .pipe(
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
      Effect.flatMap(({ bytes }) =>
        bytes.length === resolved.sizeBytes &&
        computeSha256Hex(bytes) === resolved.sha256
          ? Effect.succeed(bytes)
          : Effect.fail(
              new StorageUnavailable({
                reason: "stored artefact integrity verification failed",
              }),
            ),
      ),
    );
}

export function createPictureView(
  objectStore: ArtefactObjectStoreService,
  maker: PictureMakerService,
): (
  resolved: ResolvedArtefactDownload,
  size: PictureSize,
  knownTag: string | null,
) => Effect.Effect<ShownPicture, ArtefactNotAPicture | StorageUnavailable> {
  const places = Semaphore.makeUnsafe(PICTURES_AT_THE_SAME_TIME);
  return (resolved, size, knownTag) => {
    if (!canShowAsPicture(resolved.detectedMimeType)) {
      return Effect.fail(notAPicture());
    }
    const tag = pictureTag(resolved.sha256, size);
    if (tag === knownTag) return Effect.succeed({ _tag: "Unchanged", tag });
    const makeOnce = Effect.suspend(() => {
      const found = maker.find(tag);
      if (found !== undefined) return Effect.succeed(found);
      return readStoredArtefact(
        objectStore,
        resolved,
        MAX_ARTEFACT_UPLOAD_BYTES,
      ).pipe(
        Effect.filterOrFail(
          (bytes) =>
            readPictureShape(bytes, resolved.detectedMimeType) !== null,
          notAPicture,
        ),
        Effect.flatMap((bytes) =>
          maker.make({ tag, bytes, longestSide: PICTURE_LONGEST_SIDE[size] }),
        ),
      );
    });
    const found = maker.find(tag);
    return (
      found !== undefined
        ? Effect.succeed(found)
        : places.withPermits(
            resolved.sizeBytes > LARGE_FILE_BYTES
              ? PICTURES_AT_THE_SAME_TIME
              : 1,
          )(makeOnce)
    ).pipe(Effect.map((bytes) => ({ _tag: "Picture", tag, bytes }) as const));
  };
}
