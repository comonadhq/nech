import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPart } from "./file-places";

export interface Sender {
  readonly workspaceId: string;
  readonly callerId: string;
  readonly isGuest: boolean;
}

export interface SlowestSpeed {
  readonly afterMs: number;
  readonly bytesInOneSecond: number;
}

export interface ReceiverLimits {
  readonly slotsOfLinks: number;
  readonly linksOfOneWorkspace: number;
  readonly slotsOfOneMember: number;
  readonly slotsOfOneGuest: number;
  readonly longestMs: number;
  readonly slowest: SlowestSpeed;
}

export const RECEIVER_LIMITS: ReceiverLimits = {
  slotsOfLinks: 8,
  linksOfOneWorkspace: 4,
  slotsOfOneMember: 2,
  slotsOfOneGuest: 1,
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
  | {
      readonly kind:
        | "too_large"
        | "no_slot"
        | "refused"
        | "no_disk"
        | "broken"
        | "too_slow"
        | "late";
    };

export interface ReceiveOptions {
  readonly sender: Sender;
  readonly maxBytes: number;
  readonly lateAt: number;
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

export function createFileReceiver({
  limits = RECEIVER_LIMITS,
  folder = tmpdir(),
  openFile = openNamelessFile,
}: {
  readonly limits?: ReceiverLimits;
  readonly folder?: string;
  readonly openFile?: (folder: string) => Promise<NamelessFile>;
} = {}): FileReceiver {
  const held = new Set<Sender>();

  const hasSlotFor = (sender: Sender): boolean => {
    const sameWorkspace = [...held].filter(
      ({ workspaceId }) => workspaceId === sender.workspaceId,
    );
    const sameCaller = sameWorkspace.filter(
      ({ callerId }) => callerId === sender.callerId,
    );
    return (
      held.size < limits.slotsOfLinks &&
      sameWorkspace.length < limits.linksOfOneWorkspace &&
      sameCaller.length <
        (sender.isGuest ? limits.slotsOfOneGuest : limits.slotsOfOneMember)
    );
  };

  const receiveInto = async (
    file: NamelessFile,
    request: Request,
    { maxBytes, lateAt }: ReceiveOptions,
  ): Promise<number | Exclude<Received["kind"], "received">> => {
    const { slowest } = limits;
    const declared = request.headers.get("content-length");
    const reader = request.body?.getReader();
    const end = new AbortController();
    const start = performance.now();
    const untilLateMs = lateAt - Date.now();
    const timer = setTimeout(
      () => end.abort(),
      Math.min(limits.longestMs, untilLateMs),
    );
    const endOfTime = untilLateMs < limits.longestMs ? "late" : "too_slow";
    let length = 0;
    try {
      while (reader !== undefined) {
        const part = await readPart(reader, end.signal, slowest.afterMs);
        if (part === "end") break;
        if (part === "broken") return "broken";
        if (part === "too_slow")
          return end.signal.aborted ? endOfTime : "too_slow";
        if (length + part.length > maxBytes) return "too_large";
        try {
          await file.write(part, length);
        } catch {
          return "no_disk";
        }
        length += part.length;
        const passedMs = performance.now() - start;
        if (
          passedMs >= slowest.afterMs &&
          length < (passedMs / 1_000) * slowest.bytesInOneSecond
        )
          return "too_slow";
      }
      return declared === null || Number(declared) === length
        ? length
        : "broken";
    } finally {
      clearTimeout(timer);
      void reader?.cancel().catch(() => undefined);
    }
  };

  return {
    senders: () => held.size,
    receive: async (request, options) => {
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > options.maxBytes) return { kind: "too_large" };
      if (Date.now() >= options.lateAt) return { kind: "late" };
      if (!hasSlotFor(options.sender)) return { kind: "no_slot" };
      const slot = { ...options.sender };
      held.add(slot);
      let file: NamelessFile | null = null;
      const close = async (): Promise<void> => {
        const closing = file;
        file = null;
        try {
          await closing?.close();
        } finally {
          held.delete(slot);
        }
      };
      let isKept = false;
      try {
        const opened = await openFile(folder).catch(() => null);
        if (opened === null) return { kind: "no_disk" };
        file = opened;
        if (!(await options.mayStart())) return { kind: "refused" };
        const length = await receiveInto(opened, request, options);
        if (typeof length === "string") return { kind: length };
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
