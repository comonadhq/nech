import { memoryOfUpload, memoryShares, type MemoryShares } from "@nech/runtime";
import { readPart } from "./body-parts";
import { createTurns, type Caller } from "./turns";

export const MAX_JSON_BODY_BYTES = 4_194_304;
export const JSON_BYTES_WITHOUT_PLACE = 262_144;
export const MAX_SMALL_JSON_BYTES = 65_536;

export type FileCaller = Caller;

export interface FilePlace {
  readonly ended: AbortSignal;
  readonly startWork: (bytes: number) => Promise<boolean>;
  readonly release: () => void;
}

export interface FilePlaces {
  readonly take: (
    caller: FileCaller,
    signal?: AbortSignal,
  ) => Promise<FilePlace | null>;
}

export interface FilePlaceLimits {
  readonly places: number;
  readonly placesOfOneWorkspace: number;
  readonly placesOfOneCaller: number;
  readonly waitingOfOneCaller: number;
  readonly longestWaitMs: number;
  readonly longestHoldMs: number;
}

export const LONGEST_FILE_REQUEST_SECONDS = 180;

export const FILE_PLACE_LIMITS: FilePlaceLimits = {
  places: 3,
  placesOfOneWorkspace: 2,
  placesOfOneCaller: 1,
  waitingOfOneCaller: 20,
  longestWaitMs: 30_000,
  longestHoldMs: 120_000,
};

export const NO_FREE_FILE_PLACE = {
  code: "STORAGE_UNAVAILABLE",
  message:
    "The API works on a fixed number of files at the same time. Nothing was saved. Try again in some seconds.",
  httpStatus: 503,
  trpcCode: "INTERNAL_SERVER_ERROR",
  retryAfterSeconds: 5,
} as const;

export function createFilePlaces(
  limits: FilePlaceLimits = FILE_PLACE_LIMITS,
): FilePlaces {
  const turns = createTurns<FileCaller>({
    ...limits,
    isFree: (_caller, held) =>
      held.all < limits.places &&
      held.ofWorkspace < limits.placesOfOneWorkspace &&
      held.ofCaller < limits.placesOfOneCaller,
  });
  return {
    take: async (caller, signal) => {
      const giveBack = await turns.take(caller, signal);
      if (giveBack === null) return null;
      const end = new AbortController();
      const timer = setTimeout(() => {
        end.abort();
        giveBack();
      }, limits.longestHoldMs);
      return {
        ended: end.signal,
        startWork: () => Promise.resolve(true),
        release: () => {
          clearTimeout(timer);
          giveBack();
        },
      };
    },
  };
}

export const filePlaces = createFilePlaces();

export async function takePlaceAndMemory(
  caller: FileCaller,
  bytes: number,
  signal: AbortSignal,
  places: FilePlaces = filePlaces,
  shares: MemoryShares = memoryShares,
): Promise<FilePlace | null> {
  const place = await places.take(caller, signal);
  if (place === null) return null;
  const share = await shares.take(bytes, signal);
  if (share === null) {
    place.release();
    return null;
  }
  return {
    ended: place.ended,
    startWork: (allBytes) =>
      share.growTo(
        memoryOfUpload(allBytes),
        AbortSignal.any([signal, place.ended]),
      ),
    release: () => {
      share.release();
      place.release();
    },
  };
}

export function fileCallerOf(principal: {
  readonly workspaceId: string;
  readonly participantId: string;
}): FileCaller {
  return {
    workspaceId: principal.workspaceId,
    callerId: principal.participantId,
  };
}

export type FileBody =
  | {
      readonly kind: "read";
      readonly bytes: Uint8Array;
      readonly place: FilePlace | null;
    }
  | { readonly kind: "too_large" }
  | { readonly kind: "no_place" }
  | { readonly kind: "broken" }
  | { readonly kind: "too_slow" };

export async function readBodyInPlace(
  request: Request,
  {
    maxBytes,
    bytesWithoutPlace,
    takePlace,
  }: {
    readonly maxBytes: number;
    readonly bytesWithoutPlace: number;
    readonly takePlace: (bytes: number) => Promise<FilePlace | null>;
  },
): Promise<FileBody> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return { kind: "too_large" };
  const possibleBytes = declared > 0 ? declared : maxBytes;
  let place: FilePlace | null = null;
  const needsPlace = (bytes: number): boolean =>
    place === null && bytes > bytesWithoutPlace;
  if (bytesWithoutPlace === 0 || needsPlace(declared)) {
    place = await takePlace(possibleBytes);
    if (place === null) return { kind: "no_place" };
  }
  const reader = request.body?.getReader();
  const stop = (kind: Exclude<FileBody["kind"], "read">): FileBody => {
    place?.release();
    void reader?.cancel().catch(() => undefined);
    return { kind };
  };
  const parts: Uint8Array[] = [];
  let length = 0;
  while (reader !== undefined) {
    const part = await readPart(reader, place?.ended);
    if (part === "too_slow" || part === "broken") return stop(part);
    if (part === "end") break;
    length += part.length;
    if (length > maxBytes) return stop("too_large");
    if (needsPlace(length)) {
      place = await takePlace(possibleBytes);
      if (place === null) return stop("no_place");
    }
    parts.push(part);
  }
  if (place !== null && !(await place.startWork(length))) {
    return stop("no_place");
  }
  return { kind: "read", bytes: Buffer.concat(parts, length), place };
}
