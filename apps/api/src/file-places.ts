import { memoryOfUpload, memoryShares, type MemoryShares } from "@nech/runtime";

export const MAX_JSON_BODY_BYTES = 4_194_304;
export const JSON_BYTES_WITHOUT_PLACE = 262_144;
export const MAX_SMALL_JSON_BYTES = 65_536;

export interface FileCaller {
  readonly workspaceId: string;
  readonly callerId: string;
  readonly isUploadAddress?: boolean;
}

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
  readonly placesOfUploadAddresses: number;
  readonly uploadAddressesOfOneWorkspace: number;
  readonly waitingOfOneCaller: number;
  readonly waitingOfOneUploadAddress: number;
  readonly longestWaitMs: number;
  readonly longestHoldMs: number;
}

export const LONGEST_FILE_REQUEST_SECONDS = 180;

export const FILE_PLACE_LIMITS: FilePlaceLimits = {
  places: 3,
  placesOfOneWorkspace: 2,
  placesOfOneCaller: 1,
  placesOfUploadAddresses: 2,
  uploadAddressesOfOneWorkspace: 1,
  waitingOfOneCaller: 20,
  waitingOfOneUploadAddress: 2,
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

interface Waiting {
  readonly caller: FileCaller;
  readonly serve: () => void;
}

export function createFilePlaces(
  limits: FilePlaceLimits = FILE_PLACE_LIMITS,
): FilePlaces {
  const held = new Set<FileCaller>();
  const queue = new Set<Waiting>();

  const isFreeFor = (caller: FileCaller): boolean => {
    const sameWorkspace = [...held].filter(
      ({ workspaceId }) => workspaceId === caller.workspaceId,
    );
    const sameCaller = sameWorkspace.filter(
      ({ callerId }) => callerId === caller.callerId,
    );
    if (caller.isUploadAddress === true) {
      const addresses = [...held].filter((other) => other.isUploadAddress);
      if (
        addresses.length >= limits.placesOfUploadAddresses ||
        addresses.filter(
          ({ workspaceId }) => workspaceId === caller.workspaceId,
        ).length >= limits.uploadAddressesOfOneWorkspace
      )
        return false;
    }
    return (
      held.size < limits.places &&
      sameWorkspace.length < limits.placesOfOneWorkspace &&
      sameCaller.length < limits.placesOfOneCaller
    );
  };

  const hold = (caller: FileCaller): FilePlace => {
    const holder = { ...caller };
    const end = new AbortController();
    held.add(holder);
    const release = (): void => {
      if (!held.delete(holder)) return;
      clearTimeout(timer);
      for (const waiting of queue) {
        if (isFreeFor(waiting.caller)) waiting.serve();
      }
    };
    const timer = setTimeout(() => {
      end.abort();
      release();
    }, limits.longestHoldMs);
    return {
      ended: end.signal,
      startWork: () => Promise.resolve(true),
      release,
    };
  };

  return {
    take: (caller, signal) => {
      if (signal?.aborted === true) return Promise.resolve(null);
      if (isFreeFor(caller)) return Promise.resolve(hold(caller));
      const ownWaiting = [...queue].filter(
        (waiting) =>
          waiting.caller.workspaceId === caller.workspaceId &&
          waiting.caller.callerId === caller.callerId,
      );
      const mostWaiting =
        caller.isUploadAddress === true
          ? limits.waitingOfOneUploadAddress
          : limits.waitingOfOneCaller;
      if (ownWaiting.length >= mostWaiting) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        const leave = (place: FilePlace | null): void => {
          queue.delete(waiting);
          clearTimeout(timer);
          signal?.removeEventListener("abort", giveUp);
          resolve(place);
        };
        const giveUp = (): void => leave(null);
        const waiting: Waiting = { caller, serve: () => leave(hold(caller)) };
        const timer = setTimeout(giveUp, limits.longestWaitMs);
        signal?.addEventListener("abort", giveUp, { once: true });
        queue.add(waiting);
      });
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

export function uploadAddressCallerOf(
  principal: Parameters<typeof fileCallerOf>[0],
): FileCaller {
  return {
    workspaceId: principal.workspaceId,
    callerId: `${principal.participantId}:upload-address`,
    isUploadAddress: true,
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

export interface SlowestSpeed {
  readonly afterMs: number;
  readonly bytesInOneSecond: number;
}

export const SLOWEST_UPLOAD: SlowestSpeed = {
  afterMs: 15_000,
  bytesInOneSecond: 32_768,
};

export async function readBodyInPlace(
  request: Request,
  {
    maxBytes,
    bytesWithoutPlace,
    takePlace,
    slowest,
  }: {
    readonly maxBytes: number;
    readonly bytesWithoutPlace: number;
    readonly slowest?: SlowestSpeed;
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
  const start = performance.now();
  const isTooSlow = (): boolean => {
    if (slowest === undefined) return false;
    const passedMs = performance.now() - start;
    return (
      passedMs >= slowest.afterMs &&
      length < (passedMs / 1_000) * slowest.bytesInOneSecond
    );
  };
  while (reader !== undefined) {
    const part = await readPart(reader, place?.ended, slowest?.afterMs);
    if (part === "too_slow" || part === "broken") return stop(part);
    if (part === "end") break;
    length += part.length;
    if (length > maxBytes) return stop("too_large");
    if (isTooSlow()) return stop("too_slow");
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

interface BodyReader {
  readonly read: () => Promise<{
    readonly done: boolean;
    readonly value?: Uint8Array | undefined;
  }>;
}

export async function readPart(
  reader: BodyReader,
  ended: AbortSignal | undefined,
  longestPauseMs: number | undefined,
): Promise<Uint8Array | "end" | "broken" | "too_slow"> {
  if (ended?.aborted === true) return "too_slow";
  const { promise: timeIsOver, resolve } = Promise.withResolvers<
    "broken" | "too_slow"
  >();
  const stop = (): void => resolve("too_slow");
  const pause =
    longestPauseMs === undefined
      ? undefined
      : setTimeout(() => resolve("too_slow"), longestPauseMs);
  ended?.addEventListener("abort", stop, { once: true });
  try {
    const next = reader.read().then(
      ({ done, value }) => (done ? "end" : (value ?? new Uint8Array())),
      () => "broken" as const,
    );
    return await Promise.race([next, timeIsOver]);
  } finally {
    clearTimeout(pause);
    ended?.removeEventListener("abort", stop);
  }
}
