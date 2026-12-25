import type { ParticipantPrincipal } from "@nech/auth";
import type { ApiErrorSpec } from "./errors";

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

export const FILE_PLACE_LIMITS: FilePlaceLimits = {
  places: 5,
  placesOfOneWorkspace: 2,
  placesOfOneCaller: 1,
  waitingOfOneCaller: 20,
  longestWaitMs: 10_000,
  longestHoldMs: 60_000,
};

export const NO_FREE_FILE_PLACE: ApiErrorSpec = {
  code: "STORAGE_UNAVAILABLE",
  message:
    "The API works on a fixed number of files at the same time. Try again in some seconds.",
  httpStatus: 503,
  trpcCode: "INTERNAL_SERVER_ERROR",
  retryAfterSeconds: 5,
};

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

export const filePlaces = createFilePlaces();

export function fileCallerOf(principal: ParticipantPrincipal): FileCaller {
  return {
    workspaceId: principal.workspaceId,
    callerId: principal.participantId,
  };
}

const SENT_AT_ONCE_BYTES = 1_048_576;
const PART_BYTES = 262_144;

export function sendFile(
  bytes: Uint8Array,
  place: FilePlace,
): Buffer<ArrayBuffer> | ReadableStream<Uint8Array> {
  if (bytes.length <= SENT_AT_ONCE_BYTES) {
    place.release();
    return Buffer.from(bytes);
  }
  let rest: Uint8Array | null = bytes;
  let at = 0;
  const finish = (): void => {
    rest = null;
    place.release();
  };
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        place.ended.addEventListener(
          "abort",
          () => {
            if (rest === null) return;
            rest = null;
            controller.error(new Error("the file took too long to send"));
          },
          { once: true },
        );
      },
      pull(controller) {
        if (rest === null) return;
        controller.enqueue(rest.slice(at, at + PART_BYTES));
        at += PART_BYTES;
        if (at < rest.length) return;
        finish();
        controller.close();
      },
      cancel: finish,
    },
    { highWaterMark: 0 },
  );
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

async function readPart(
  reader: ReadableStreamDefaultReader<Uint8Array>,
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
