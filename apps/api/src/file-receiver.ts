import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPart } from "./body-parts";
import { createTurns, type Caller } from "./turns";

export interface Sender extends Caller {
  readonly isGuest: boolean;
  readonly isLink: boolean;
}

export interface SlowestSpeed {
  readonly afterMs: number;
  readonly bytesInOneSecond: number;
}

export interface ReceiverLimits {
  readonly slots: number;
  readonly slotsOfOneWorkspace: number;
  readonly slotsOfLinks: number;
  readonly linksOfOneWorkspace: number;
  readonly slotsOfOneMember: number;
  readonly slotsOfOneGuest: number;
  readonly waitingOfOneCaller: number;
  readonly longestWaitMs: number;
  readonly longestMs: number;
  readonly slowest: SlowestSpeed;
}

export const RECEIVER_LIMITS: ReceiverLimits = {
  slots: 16,
  slotsOfOneWorkspace: 10,
  slotsOfLinks: 8,
  linksOfOneWorkspace: 4,
  slotsOfOneMember: 2,
  slotsOfOneGuest: 1,
  waitingOfOneCaller: 2,
  longestWaitMs: 30_000,
  longestMs: 600_000,
  slowest: { afterMs: 15_000, bytesInOneSecond: 32_768 },
};

export interface NamelessFile {
  readonly write: (part: Uint8Array, position: number) => Promise<void>;
  readonly read: (sizeBytes: number) => Promise<Uint8Array>;
  readonly close: () => Promise<void>;
}

export interface ReceivedFile {
  readonly sizeBytes: number;
  readonly read: () => Promise<Uint8Array>;
  readonly close: () => Promise<void>;
}

export type Received =
  | { readonly kind: "received"; readonly file: ReceivedFile }
  | { readonly kind: "no_disk"; readonly reason: string }
  | {
      readonly kind:
        "too_large" | "no_slot" | "refused" | "broken" | "too_slow" | "late";
    };

export interface ReceiveOptions {
  readonly sender: Sender;
  readonly maxBytes: number;
  readonly endsAt: number;
  readonly askForMoreTime: () => Promise<number | null>;
  readonly mayStart: () => Promise<boolean>;
}

export interface FileReceiver {
  readonly receive: (
    request: Request,
    options: ReceiveOptions,
  ) => Promise<Received>;
  readonly senders: () => number;
}

export async function openNamelessFile(folder: string): Promise<NamelessFile> {
  const path = join(folder, `nech-upload-${randomUUID()}`);
  const handle = await open(path, "wx+", 0o600);
  try {
    await unlink(path);
  } catch (error) {
    await handle.close();
    throw error;
  }
  return {
    write: async (part, position) => {
      let written = 0;
      while (written < part.length) {
        const { bytesWritten } = await handle.write(
          part,
          written,
          part.length - written,
          position + written,
        );
        written += bytesWritten;
      }
    },
    read: async (sizeBytes) => {
      const bytes = Buffer.allocUnsafe(sizeBytes);
      let length = 0;
      while (length < sizeBytes) {
        const { bytesRead } = await handle.read(
          bytes,
          length,
          sizeBytes - length,
          length,
        );
        if (bytesRead === 0) throw new Error("the received file is too short");
        length += bytesRead;
      }
      return bytes;
    },
    close: () => handle.close(),
  };
}

export const reasonOf = (error: unknown): string =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "unknown";

function startTime(
  longestMs: number,
  endsAt: number,
  askForMoreTime: () => Promise<number | null>,
) {
  const end = new AbortController();
  let reason: "late" | "too_slow" = "too_slow";
  let untilEnd: ReturnType<typeof setTimeout> | undefined;
  const longest = setTimeout(() => end.abort(), longestMs);
  const waitUntil = (moment: number): void => {
    untilEnd = setTimeout(() => void ask(), Math.max(0, moment - Date.now()));
  };
  const ask = async (): Promise<void> => {
    const moment = await askForMoreTime().catch(() => null);
    if (end.signal.aborted) return;
    if (moment !== null && moment > Date.now()) return waitUntil(moment);
    reason = "late";
    end.abort();
  };
  waitUntil(endsAt);
  return {
    isOver: end.signal,
    reason: () => reason,
    stop: () => {
      clearTimeout(longest);
      clearTimeout(untilEnd);
      end.abort();
    },
  };
}

export function createFileReceiver({
  limits = RECEIVER_LIMITS,
  folder = tmpdir(),
  openFile = openNamelessFile,
}: {
  readonly limits?: ReceiverLimits;
  readonly folder?: string;
  readonly openFile?: (folder: string) => Promise<NamelessFile>;
} = {}): FileReceiver {
  const turns = createTurns<Sender>({
    ...limits,
    isFree: ({ callerId, isGuest, isLink, workspaceId }, held) => {
      const own = held.callers.filter(
        (other) => other.callerId === callerId && other.isLink === isLink,
      );
      const links = held.callers.filter((other) => other.isLink);
      const linksOfWorkspace = links.filter(
        (other) => other.workspaceId === workspaceId,
      );
      return (
        held.all < limits.slots &&
        held.ofWorkspace < limits.slotsOfOneWorkspace &&
        own.length <
          (isGuest ? limits.slotsOfOneGuest : limits.slotsOfOneMember) &&
        (!isLink ||
          (links.length < limits.slotsOfLinks &&
            linksOfWorkspace.length < limits.linksOfOneWorkspace))
      );
    },
  });

  const receiveInto = async (
    file: NamelessFile,
    request: Request,
    { maxBytes, endsAt, askForMoreTime }: ReceiveOptions,
  ): Promise<number | Exclude<Received, { readonly kind: "received" }>> => {
    const { slowest } = limits;
    const declared = request.headers.get("content-length");
    const reader = request.body?.getReader();
    const time = startTime(limits.longestMs, endsAt, askForMoreTime);
    const start = performance.now();
    let length = 0;
    try {
      while (reader !== undefined) {
        const part = await readPart(reader, time.isOver, slowest.afterMs);
        if (part === "end") break;
        if (part === "broken") return { kind: "broken" };
        if (part === "too_slow") return { kind: time.reason() };
        if (length + part.length > maxBytes) return { kind: "too_large" };
        try {
          await file.write(part, length);
        } catch (error) {
          return { kind: "no_disk", reason: reasonOf(error) };
        }
        length += part.length;
        const passedMs = performance.now() - start;
        if (
          passedMs >= slowest.afterMs &&
          length < (passedMs / 1_000) * slowest.bytesInOneSecond
        )
          return { kind: "too_slow" };
      }
      return declared === null || Number(declared) === length
        ? length
        : { kind: "broken" };
    } finally {
      time.stop();
      void reader?.cancel().catch(() => undefined);
    }
  };

  return {
    senders: turns.held,
    receive: async (request, options) => {
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > options.maxBytes) return { kind: "too_large" };
      const giveBack = await turns.take(options.sender, request.signal);
      if (giveBack === null) return { kind: "no_slot" };
      let file: NamelessFile | null = null;
      const close = async (): Promise<void> => {
        const closing = file;
        file = null;
        try {
          await closing?.close();
        } finally {
          giveBack();
        }
      };
      let isKept = false;
      try {
        try {
          file = await openFile(folder);
        } catch (error) {
          return { kind: "no_disk", reason: reasonOf(error) };
        }
        const opened = file;
        if (!(await options.mayStart())) return { kind: "refused" };
        const length = await receiveInto(opened, request, options);
        if (typeof length !== "number") return length;
        isKept = true;
        return {
          kind: "received",
          file: {
            sizeBytes: length,
            read: () => opened.read(length),
            close,
          },
        };
      } finally {
        if (!isKept) await close();
      }
    },
  };
}

export const fileReceiver = createFileReceiver();
