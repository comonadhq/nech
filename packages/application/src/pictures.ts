import { computeSha256Hex, type WorkspaceId } from "@nech/auth";
import {
  ArtefactNotAPicture,
  canShowAsPicture,
  kindOfPicture,
  MAX_ARTEFACT_UPLOAD_BYTES,
  memoryOfPicture,
  pictureTag,
  readPictureShape,
  StorageUnavailable,
  type PictureForm,
  type PictureShape,
} from "@nech/domain";
import { Clock, Context, Effect, Semaphore } from "effect";
import type {
  ArtefactObjectStoreService,
  ResolvedArtefactDownload,
} from "./artefacts";

export type PictureFailure = ArtefactNotAPicture | StorageUnavailable;

export interface PictureMakerService {
  readonly withMemory: <A, E, R>(
    bytes: number,
    work: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
  readonly find: (key: string) => Uint8Array | undefined;
  readonly make: (input: {
    readonly key: string;
    readonly bytes: Uint8Array;
    readonly form: PictureForm;
    readonly shape: PictureShape;
  }) => Effect.Effect<Uint8Array, PictureFailure>;
}

export class PictureMaker extends Context.Service<
  PictureMaker,
  PictureMakerService
>()("@nech/application/PictureMaker") {}

export interface PictureCopy {
  readonly _tag: "Picture";
  readonly tag: string;
  readonly bytes: Uint8Array;
}

export type ShownPicture =
  { readonly _tag: "Unchanged"; readonly tag: string } | PictureCopy;

const PICTURES_AT_THE_SAME_TIME = 4;
const PICTURES_OF_ONE_WORKSPACE = 2;
const REQUESTS_OF_ONE_WORKSPACE = 60;
const LARGE_PICTURE_POINTS = 13_000_000;
const REMEMBERED_FAILURES = 1_000;
const LONGEST_WAIT = "30 seconds";
const REFUSED_FOR_MS = 3_600_000;
const STOPPED_FOR_MS = 60_000;

const notAPicture = (): ArtefactNotAPicture =>
  new ArtefactNotAPicture({
    reason: "Nech cannot show this file as a picture",
  });

function readStoredArtefact(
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

function createQueues(places: number, maxMembers: number) {
  const queues = new Map<
    string,
    { readonly places: Semaphore.Semaphore; members: number }
  >();
  return <A, E, R>(key: string, work: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.suspend(() => {
        const queue = queues.get(key) ?? {
          places: Semaphore.makeUnsafe(places),
          members: 0,
        };
        if (queue.members >= maxMembers) {
          return Effect.fail(
            new StorageUnavailable({
              reason: "too many pictures wait for this workspace",
            }),
          );
        }
        queue.members += 1;
        queues.set(key, queue);
        return Effect.succeed(queue);
      }),
      (queue) => queue.places.withPermits(1)(work),
      (queue) =>
        Effect.sync(() => {
          queue.members -= 1;
          if (queue.members === 0) queues.delete(key);
        }),
    );
}

function createFailureMemory() {
  const failures = new Map<
    string,
    { readonly failure: PictureFailure; readonly endsAt: number }
  >();
  return {
    refuseAgain: (key: string): Effect.Effect<void, PictureFailure> =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => {
        const known = failures.get(key);
        return known !== undefined && now < known.endsAt
          ? Effect.fail(known.failure)
          : Effect.void;
      }),
    remember: (key: string, failure: PictureFailure): Effect.Effect<void> =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        failures.delete(key);
        failures.set(key, {
          failure,
          endsAt:
            now +
            (failure._tag === "ArtefactNotAPicture"
              ? REFUSED_FOR_MS
              : STOPPED_FOR_MS),
        });
        for (const oldKey of failures.keys()) {
          if (failures.size <= REMEMBERED_FAILURES) return;
          failures.delete(oldKey);
        }
      }),
  };
}

export interface PictureView {
  readonly workspaceId: WorkspaceId;
  readonly resolved: ResolvedArtefactDownload;
  readonly form: PictureForm;
}

export interface PictureViews {
  readonly copy: (
    view: PictureView,
  ) => Effect.Effect<PictureCopy, PictureFailure>;
  readonly show: (
    view: PictureView & { readonly knownTag: string | null },
  ) => Effect.Effect<ShownPicture, PictureFailure>;
}

export function createPictureViews(
  objectStore: ArtefactObjectStoreService,
  maker: PictureMakerService,
): PictureViews {
  const places = Semaphore.makeUnsafe(PICTURES_AT_THE_SAME_TIME);
  const placeOfLarge = Semaphore.makeUnsafe(1);
  const inWorkspace = createQueues(
    PICTURES_OF_ONE_WORKSPACE,
    REQUESTS_OF_ONE_WORKSPACE,
  );
  const onePicture = createQueues(1, Number.POSITIVE_INFINITY);
  const failures = createFailureMemory();

  const copy: PictureViews["copy"] = ({ workspaceId, resolved, form }) => {
    if (!canShowAsPicture(resolved.detectedMimeType)) {
      return Effect.fail(notAPicture());
    }
    const tag = pictureTag(resolved.sha256, form);
    const key = `${workspaceId}/${tag}`;

    const makeWithin = (memoryBytes: number) =>
      Effect.gen(function* () {
        const bytes = yield* readStoredArtefact(
          objectStore,
          resolved,
          MAX_ARTEFACT_UPLOAD_BYTES,
        );
        const shape = readPictureShape(bytes, resolved.detectedMimeType);
        const neededBytes = memoryOfPicture({
          fileBytes: resolved.sizeBytes,
          points: shape === null ? 0 : shape.width * shape.height,
          kind: kindOfPicture(resolved.detectedMimeType, bytes),
        });
        if (neededBytes > memoryBytes) {
          return { _tag: "NeedsMoreMemory", neededBytes } as const;
        }
        const made =
          shape === null
            ? Effect.fail(notAPicture())
            : maker.make({ key, bytes, form, shape });
        const picture = yield* made.pipe(
          Effect.tapError((failure) => failures.remember(key, failure)),
        );
        return { _tag: "Made", picture } as const;
      }).pipe((work) => maker.withMemory(memoryBytes, work));
    const findOrMake = Effect.gen(function* () {
      const found = maker.find(key);
      if (found !== undefined) return found;
      yield* failures.refuseAgain(key);
      const small = yield* places.withPermits(1)(
        makeWithin(
          memoryOfPicture({
            fileBytes: resolved.sizeBytes,
            points: Math.min(
              resolved.picturePoints ?? LARGE_PICTURE_POINTS,
              LARGE_PICTURE_POINTS,
            ),
            kind: kindOfPicture(resolved.detectedMimeType),
          }),
        ),
      );
      if (small._tag === "Made") return small.picture;
      const large = yield* placeOfLarge.withPermits(1)(
        places.withPermits(1)(makeWithin(small.neededBytes)),
      );
      return large._tag === "Made"
        ? large.picture
        : yield* Effect.fail(notAPicture());
    });
    const found = maker.find(key);
    return (
      found !== undefined
        ? Effect.succeed(found)
        : inWorkspace(workspaceId, onePicture(key, findOrMake)).pipe(
            Effect.timeoutOrElse({
              duration: LONGEST_WAIT,
              orElse: () =>
                Effect.fail(
                  new StorageUnavailable({
                    reason: "the picture was not ready in time",
                  }),
                ),
            }),
          )
    ).pipe(Effect.map((bytes) => ({ _tag: "Picture", tag, bytes })));
  };

  return {
    copy,
    show: ({ knownTag, ...view }) => {
      const tag = pictureTag(view.resolved.sha256, view.form);
      return tag === knownTag &&
        canShowAsPicture(view.resolved.detectedMimeType)
        ? Effect.succeed({ _tag: "Unchanged", tag })
        : copy(view);
    },
  };
}
