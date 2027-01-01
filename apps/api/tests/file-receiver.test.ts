import { mkdtempSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  createFileReceiver,
  openNamelessFile,
  RECEIVER_LIMITS,
  type FileReceiver,
  type Received,
  type NamelessFile,
  type ReceiverLimits,
  type Sender,
} from "../src/file-receiver";

const MAX_BYTES = 1_000;
const isLinux = process.platform === "linux";

const senderOf = (
  workspaceId: string,
  callerId: string,
  isGuest = false,
  isLink = true,
): Sender => ({ workspaceId, callerId, isGuest, isLink });

function senderOfParts() {
  const line =
    Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      start: (controller) => line.resolve(controller),
      pull: () => {
        pulls += 1;
      },
    },
    { highWaterMark: 0 },
  );
  return { body, line: line.promise, pulls: () => pulls };
}

const requestWith = (
  body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {},
) => new Request("https://api.example/file", { method: "PUT", body, headers });

async function untilTrue(isTrue: () => boolean) {
  const end = performance.now() + 5_000;
  while (!isTrue() && performance.now() < end) await Bun.sleep(2);
  expect(isTrue()).toBe(true);
}

async function inFolder(run: (folder: string) => Promise<void>) {
  const folder = mkdtempSync(join(tmpdir(), "nech-receiver-"));
  try {
    await run(folder);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const openFilesIn = (folder: string): readonly string[] =>
  readdirSync("/proc/self/fd").flatMap((fd) => {
    try {
      const target = readlinkSync(`/proc/self/fd/${fd}`);
      return target.startsWith(folder) ? [target] : [];
    } catch {
      return [];
    }
  });

const receive = (
  receiver: FileReceiver,
  request: Request,
  options: Partial<Parameters<FileReceiver["receive"]>[1]> = {},
) =>
  receiver.receive(request, {
    sender: senderOf("w", "a"),
    maxBytes: MAX_BYTES,
    endsAt: Date.now() + 60_000,
    askForMoreTime: () => Promise.resolve(null),
    mayStart: () => Promise.resolve(true),
    ...options,
  });

describe("[control:file-receiver-bytes] The receiver of a file", () => {
  test("the bytes come back as they were sent, and the disk shows no name", () =>
    inFolder(async (folder) => {
      const receiver = createFileReceiver({ folder });
      const { body, line } = senderOfParts();
      const fileIsOpen = Promise.withResolvers<void>();
      const receiving = receive(receiver, requestWith(body), {
        mayStart: () => {
          fileIsOpen.resolve();
          return Promise.resolve(true);
        },
      });
      const controller = await line;
      controller.enqueue(Buffer.from("one "));
      await fileIsOpen.promise;
      expect(readdirSync(folder)).toEqual([]);
      if (isLinux) expect(openFilesIn(folder)).toHaveLength(1);
      controller.enqueue(Buffer.from("two"));
      controller.close();
      const received = await receiving;
      if (received.kind !== "received") throw new Error(received.kind);
      expect(received.file.sizeBytes).toBe(7);
      expect(Buffer.from(await received.file.read()).toString()).toBe(
        "one two",
      );
      expect(Buffer.from(await received.file.read()).toString()).toBe(
        "one two",
      );
      await received.file.close();
      expect(readdirSync(folder)).toEqual([]);
    }));

  test("a sender waits while the disk is busy, and nothing collects in memory", async () => {
    const writes: PromiseWithResolvers<void>[] = [];
    const receiver = createFileReceiver({
      openFile: async () => ({
        write: () => {
          const written = Promise.withResolvers<void>();
          writes.push(written);
          return written.promise;
        },
        read: () => Promise.resolve(new Uint8Array()),
        close: () => Promise.resolve(),
      }),
    });
    const { body, line, pulls } = senderOfParts();
    const receiving = receive(receiver, requestWith(body));
    const controller = await line;
    controller.enqueue(Buffer.from("a"));
    await untilTrue(() => writes.length === 1);
    const askedBefore = pulls();
    controller.enqueue(Buffer.from("b"));
    await Bun.sleep(20);
    expect([writes.length, pulls()]).toEqual([1, askedBefore]);
    writes[0]?.resolve();
    await untilTrue(() => writes.length === 2);
    writes[1]?.resolve();
    controller.close();
    expect((await receiving).kind).toBe("received");
  });
});

describe("[control:file-receiver-end] Each end", () => {
  const oneSlot: ReceiverLimits = {
    ...RECEIVER_LIMITS,
    slotsOfOneMember: 1,
    longestWaitMs: 20,
  };
  const brokenDisk = (part: keyof NamelessFile) => async (folder: string) => {
    const file = await openNamelessFile(folder);
    return {
      ...file,
      [part]: () => Promise.reject(new Error("ENOSPC")),
    };
  };
  const steps: readonly {
    readonly name: string;
    readonly kind: Received["kind"];
    readonly limits?: Partial<ReceiverLimits>;
    readonly openFile?: (folder: string) => Promise<NamelessFile>;
    readonly options?: () => Partial<Parameters<FileReceiver["receive"]>[1]>;
    readonly send: (
      controller: ReadableStreamDefaultController<Uint8Array>,
    ) => void;
  }[] = [
    {
      name: "a complete file",
      kind: "received",
      send: (line) => {
        line.enqueue(Buffer.from("x"));
        line.close();
      },
    },
    {
      name: "a body above the limit",
      kind: "too_large",
      send: (line) => line.enqueue(new Uint8Array(MAX_BYTES + 1)),
    },
    {
      name: "a broken line",
      kind: "broken",
      send: (line) => {
        line.enqueue(Buffer.from("x"));
        setTimeout(() => line.error(new Error("reset")), 10);
      },
    },
    {
      name: "a sender that stops",
      kind: "too_slow",
      limits: { slowest: { afterMs: 40, bytesInOneSecond: 1 } },
      send: (line) => line.enqueue(Buffer.from("x")),
    },
    {
      name: "a sender that creeps",
      kind: "too_slow",
      limits: { slowest: { afterMs: 60, bytesInOneSecond: 10_000 } },
      send: (line) => {
        const timer = setInterval(() => {
          try {
            line.enqueue(Buffer.from("x"));
          } catch {
            clearInterval(timer);
          }
        }, 15);
      },
    },
    {
      name: "the longest time",
      kind: "too_slow",
      limits: { longestMs: 40 },
      send: (line) => line.enqueue(Buffer.from("x")),
    },
    {
      name: "the end of the link",
      kind: "late",
      options: () => ({ endsAt: Date.now() + 40 }),
      send: (line) => line.enqueue(Buffer.from("x")),
    },
    {
      name: "a link that is over",
      kind: "late",
      options: () => ({ endsAt: Date.now() - 1 }),
      send: () => undefined,
    },
    {
      name: "a question about more time that fails",
      kind: "late",
      options: () => ({
        endsAt: Date.now() + 20,
        askForMoreTime: () => Promise.reject(new Error("no database")),
      }),
      send: () => undefined,
    },
    {
      name: "a refusal before the first byte",
      kind: "refused",
      options: () => ({ mayStart: () => Promise.resolve(false) }),
      send: () => undefined,
    },
    {
      name: "a disk that takes no file",
      kind: "no_disk",
      openFile: () => Promise.reject(new Error("EMFILE")),
      send: () => undefined,
    },
    {
      name: "a full disk",
      kind: "no_disk",
      openFile: brokenDisk("write"),
      send: (line) => line.enqueue(Buffer.from("x")),
    },
  ];
  for (const { name, kind, limits, openFile, options, send } of steps) {
    test(`${name} frees the slot and the disk`, () =>
      inFolder(async (folder) => {
        const receiver = createFileReceiver({
          folder,
          limits: { ...oneSlot, ...limits },
          ...(openFile === undefined ? {} : { openFile }),
        });
        const { body, line } = senderOfParts();
        const receiving = receive(receiver, requestWith(body), options?.());
        send(await line);
        const received = await receiving;
        expect(received.kind).toBe(kind);
        if (received.kind === "received") {
          const second = await receive(
            receiver,
            requestWith(new Uint8Array(1)),
          );
          expect(second.kind).toBe("no_slot");
          await received.file.close();
          await received.file.close();
        }
        expect(receiver.senders()).toBe(0);
        expect(readdirSync(folder)).toEqual([]);
        if (isLinux) expect(openFilesIn(folder)).toEqual([]);
      }));
  }

  test("a refusal that throws frees the slot and the disk too", () =>
    inFolder(async (folder) => {
      const receiver = createFileReceiver({ folder, limits: oneSlot });
      const receiving = receive(receiver, requestWith(new Uint8Array(1)), {
        mayStart: () => Promise.reject(new Error("no database")),
      });
      expect(receiving).rejects.toThrow("no database");
      await receiving.catch(() => undefined);
      expect(receiver.senders()).toBe(0);
      if (isLinux) expect(openFilesIn(folder)).toEqual([]);
    }));

  test("a false length is a broken file, and a length above the limit needs no slot", () =>
    inFolder(async (folder) => {
      const receiver = createFileReceiver({ folder });
      const { body, line } = senderOfParts();
      const receiving = receive(
        receiver,
        requestWith(body, { "content-length": "5" }),
      );
      const controller = await line;
      controller.enqueue(Buffer.from("four"));
      controller.close();
      expect((await receiving).kind).toBe("broken");
      let asked = 0;
      const large = await receive(
        receiver,
        requestWith(senderOfParts().body, {
          "content-length": String(MAX_BYTES + 1),
        }),
        {
          mayStart: () => {
            asked += 1;
            return Promise.resolve(true);
          },
        },
      );
      expect([large.kind, asked, receiver.senders()]).toEqual([
        "too_large",
        0,
        0,
      ]);
    }));
});

test("[control:file-receiver-slots] eight links at the same time, four of one Workspace, two of one member and one of one guest", () =>
  inFolder(async (folder) => {
    const receiver = createFileReceiver({
      folder,
      limits: { ...RECEIVER_LIMITS, longestWaitMs: 10 },
    });
    const lines: ReadableStreamDefaultController<Uint8Array>[] = [];
    const receiving: Promise<unknown>[] = [];
    const kindOf = async (sender: Sender) => {
      const { body, line } = senderOfParts();
      const hasSlot = Promise.withResolvers<"holds a slot">();
      const call = receive(receiver, requestWith(body), {
        sender,
        mayStart: () => {
          hasSlot.resolve("holds a slot");
          return Promise.resolve(true);
        },
      });
      const first = await Promise.race([
        call.then(({ kind }) => kind),
        hasSlot.promise,
      ]);
      if (first === "holds a slot") {
        lines.push(await line);
        receiving.push(call);
      }
      return first;
    };
    const kinds: string[] = [];
    for (const sender of [
      senderOf("one", "guest", true),
      senderOf("one", "guest", true),
      senderOf("one", "member"),
      senderOf("one", "member"),
      senderOf("one", "member"),
      senderOf("one", "other"),
      senderOf("one", "third"),
      senderOf("two", "a"),
      senderOf("two", "b"),
      senderOf("two", "c"),
      senderOf("two", "d"),
      senderOf("three", "a"),
    ])
      kinds.push(await kindOf(sender));
    const holds = "holds a slot";
    expect(kinds).toEqual([
      holds,
      "no_slot",
      holds,
      holds,
      "no_slot",
      holds,
      "no_slot",
      holds,
      holds,
      holds,
      holds,
      "no_slot",
    ]);
    for (const line of lines) line.error(new Error("reset"));
    await Promise.all(receiving);
    expect(receiver.senders()).toBe(0);
    expect(await kindOf(senderOf("three", "a"))).toBe(holds);
    for (const line of lines.slice(-1)) line.error(new Error("reset"));
  }));

test("[control:file-receiver-app-slots] links have eight slots at most, a person has two for files of the app in all Workspaces, and sixteen senders are the most", () =>
  inFolder(async (folder) => {
    const receiver = createFileReceiver({
      folder,
      limits: { ...RECEIVER_LIMITS, longestWaitMs: 10 },
    });
    const lines: ReadableStreamDefaultController<Uint8Array>[] = [];
    const receiving: Promise<unknown>[] = [];
    const kindOf = async (sender: Sender) => {
      const { body, line } = senderOfParts();
      const hasSlot = Promise.withResolvers<"holds a slot">();
      const call = receive(receiver, requestWith(body), {
        sender,
        mayStart: () => {
          hasSlot.resolve("holds a slot");
          return Promise.resolve(true);
        },
      });
      const first = await Promise.race([
        call.then(({ kind }) => kind),
        hasSlot.promise,
      ]);
      if (first === "holds a slot") {
        lines.push(await line);
        receiving.push(call);
      }
      return first;
    };
    const app = (workspace: string, caller: string) =>
      kindOf(senderOf(workspace, caller, false, false));
    const link = (workspace: string, caller: string) =>
      kindOf(senderOf(workspace, caller));
    const holds = "holds a slot";
    for (const caller of ["a", "b", "c", "d"])
      expect(await link("one", caller)).toBe(holds);
    expect(await link("one", "e")).toBe("no_slot");
    for (const caller of ["a", "a", "b", "b", "c", "c"])
      expect(await app("one", caller)).toBe(holds);
    expect(await app("one", "d")).toBe("no_slot");
    expect(await app("two", "a")).toBe("no_slot");
    for (const caller of ["f", "g", "h", "i"])
      expect(await link("two", caller)).toBe(holds);
    expect(await link("three", "j")).toBe("no_slot");
    for (const caller of ["d", "e"])
      expect(await app("three", caller)).toBe(holds);
    expect(await app("four", "f")).toBe("no_slot");
    expect(receiver.senders()).toBe(16);
    for (const line of lines) line.error(new Error("reset"));
    await Promise.all(receiving);
    expect(receiver.senders()).toBe(0);
  }));

test("[control:file-receiver-wait] a third file of one member waits for a slot, a fifth one does not, and a sender that leaves makes room", () =>
  inFolder(async (folder) => {
    const receiver = createFileReceiver({ folder });
    const send = () => {
      const { body, line } = senderOfParts();
      const end = new AbortController();
      const call = receive(
        receiver,
        new Request("https://api.example/file", {
          method: "PUT",
          body,
          signal: end.signal,
        }),
      );
      return { call, line, end };
    };
    const [first, second, third, fourth] = [send(), send(), send(), send()];
    expect((await send().call).kind).toBe("no_slot");
    expect(receiver.senders()).toBe(2);
    third.end.abort();
    expect((await third.call).kind).toBe("no_slot");
    (await first.line).error(new Error("reset"));
    expect((await first.call).kind).toBe("broken");
    const line = await fourth.line;
    line.enqueue(Buffer.from("x"));
    line.close();
    const received = await fourth.call;
    if (received.kind !== "received") throw new Error(received.kind);
    await received.file.close();
    (await second.line).error(new Error("reset"));
    await second.call;
    expect(receiver.senders()).toBe(0);
  }));

test("[control:file-receiver-more-time] a link that gets more time goes on, and the bytes do not wait for the answer", () =>
  inFolder(async (folder) => {
    const receiver = createFileReceiver({ folder });
    const { body, line } = senderOfParts();
    const answers = [
      Promise.withResolvers<number | null>(),
      Promise.withResolvers<number | null>(),
    ];
    let questions = 0;
    const receiving = receive(receiver, requestWith(body), {
      endsAt: Date.now() + 20,
      askForMoreTime: () =>
        answers[questions++]?.promise ?? Promise.resolve(null),
    });
    const controller = await line;
    await untilTrue(() => questions === 1);
    controller.enqueue(Buffer.from("while it asks, "));
    answers[0]?.resolve(Date.now() + 40);
    await untilTrue(() => questions === 2);
    answers[1]?.resolve(Date.now() + 60_000);
    controller.enqueue(Buffer.from("and after it"));
    controller.close();
    const received = await receiving;
    if (received.kind !== "received") throw new Error(received.kind);
    expect(Buffer.from(await received.file.read()).toString()).toBe(
      "while it asks, and after it",
    );
    await received.file.close();
  }));

test.skipIf(!isLinux)(
  "[control:file-receiver-child] a child process does not get the open file",
  () =>
    inFolder(async (folder) => {
      const receiver = createFileReceiver({ folder });
      const received = await receive(
        receiver,
        requestWith(Buffer.from("a photo with its place")),
      );
      if (received.kind !== "received") throw new Error(received.kind);
      expect(openFilesIn(folder)).toHaveLength(1);
      const { stdout } = Bun.spawnSync([
        "sh",
        "-c",
        "for fd in /proc/$$/fd/*; do readlink $fd; done",
      ]);
      expect(stdout.toString()).toContain("/");
      expect(stdout.toString()).not.toContain(folder);
      await received.file.close();
    }),
);
