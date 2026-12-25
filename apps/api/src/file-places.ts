export const MAX_JSON_BODY_BYTES = 4_194_304;
export const JSON_BYTES_WITHOUT_PLACE = 262_144;
export const MAX_SMALL_JSON_BYTES = 65_536;

export interface FileCaller {
  readonly workspaceId: string;
  readonly callerId: string;
}

export interface FilePlace {
  readonly ended: AbortSignal;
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

interface Waiting {
  readonly caller: FileCaller;
  readonly serve: () => void;
}

export function createMemoryCleaning({
  usedBytes = () => process.memoryUsage.rss(),
  clean = () => Bun.gc(true),
  limitBytes = 400_000_000,
  pauseMs = 1_000,
}: {
  readonly usedBytes?: () => number;
  readonly clean?: () => void;
  readonly limitBytes?: number;
  readonly pauseMs?: number;
} = {}): () => void {
  let isPlanned = false;
  let lastCleaning = Number.NEGATIVE_INFINITY;
  return () => {
    if (isPlanned) return;
    isPlanned = true;
    setTimeout(
      () => {
        isPlanned = false;
        if (usedBytes() <= limitBytes) return;
        lastCleaning = performance.now();
        clean();
      },
      Math.max(0, lastCleaning + pauseMs - performance.now()),
    );
  };
}

export function createFilePlaces(
  limits: FilePlaceLimits = FILE_PLACE_LIMITS,
  onRelease: () => void = () => undefined,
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
    return (
      held.size < limits.places &&
      sameWorkspace.length < limits.placesOfOneWorkspace &&
      sameCaller.length < limits.placesOfOneCaller
    );
  };

  const hold = ({ workspaceId, callerId }: FileCaller): FilePlace => {
    const holder = { workspaceId, callerId };
    const end = new AbortController();
    held.add(holder);
    const release = (): void => {
      if (!held.delete(holder)) return;
      clearTimeout(timer);
      onRelease();
      for (const waiting of queue) {
        if (isFreeFor(waiting.caller)) waiting.serve();
      }
    };
    const timer = setTimeout(() => {
      end.abort();
      release();
    }, limits.longestHoldMs);
    return { ended: end.signal, release };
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
      if (ownWaiting.length >= limits.waitingOfOneCaller) {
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

export const filePlaces = createFilePlaces(
  FILE_PLACE_LIMITS,
  createMemoryCleaning(),
);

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
  | { readonly kind: "broken" };

export async function readBodyInPlace(
  request: Request,
  {
    maxBytes,
    bytesWithoutPlace,
    takePlace,
  }: {
    readonly maxBytes: number;
    readonly bytesWithoutPlace: number;
    readonly takePlace: () => Promise<FilePlace | null>;
  },
): Promise<FileBody> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return { kind: "too_large" };
  let place: FilePlace | null = null;
  const needsPlace = (bytes: number): boolean =>
    place === null && bytes > bytesWithoutPlace;
  if (bytesWithoutPlace === 0 || needsPlace(declared)) {
    place = await takePlace();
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
    if (part === "broken") return stop("broken");
    if (part === "end") break;
    length += part.length;
    if (length > maxBytes) return stop("too_large");
    if (needsPlace(length)) {
      place = await takePlace();
      if (place === null) return stop("no_place");
    }
    parts.push(part);
  }
  return { kind: "read", bytes: Buffer.concat(parts, length), place };
}

interface BodyReader {
  readonly read: () => Promise<{
    readonly done: boolean;
    readonly value?: Uint8Array | undefined;
  }>;
}

async function readPart(
  reader: BodyReader,
  ended: AbortSignal | undefined,
): Promise<Uint8Array | "end" | "broken"> {
  if (ended?.aborted === true) return "broken";
  const { promise: timeIsOver, resolve } = Promise.withResolvers<"broken">();
  const stop = (): void => resolve("broken");
  ended?.addEventListener("abort", stop, { once: true });
  try {
    const next = reader.read().then(
      ({ done, value }) => (done ? "end" : (value ?? new Uint8Array())),
      () => "broken" as const,
    );
    return await Promise.race([next, timeIsOver]);
  } finally {
    ended?.removeEventListener("abort", stop);
  }
}
