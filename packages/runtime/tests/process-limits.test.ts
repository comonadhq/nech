import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { createPictureMaker, drawFirstPicture } from "../src/picture-maker";

const hasLimits = process.platform === "linux" && process.arch === "x64";
const folder = () => mkdtempSync(join(tmpdir(), "nech-limits-"));
const childWith = (place: string, source: string) => {
  const path = join(place, "child.ts");
  writeFileSync(path, source);
  return path;
};

test.skipIf(!hasLimits)(
  "[control:picture-process-limits] a process with its limits opens no file, no connection and no program, and it does not reach the API",
  async () => {
    const place = folder();
    writeFileSync(join(place, "here"), "x");
    try {
      const probe = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "process-limits-probe.ts"),
          String(process.pid),
          place,
        ],
        { stdout: "pipe", stderr: "inherit" },
      );
      const answer: unknown = JSON.parse(
        await new Response(probe.stdout).text(),
      );
      const names = [
        "open a file",
        "read the settings of the API",
        "follow a link of the API",
        "write a file",
        "move a file",
        "open a connection",
        "start a program",
        "start a second process",
        "send a signal",
        "send a signal to a thread",
        "send a signal with an open file",
        "leave shared memory behind",
        "slow the API down",
        "change the limits of the API",
        "read the memory of a different process",
        "control a different process",
        "read the load of the machine",
        "follow the work of the API with its clock",
        "use a call that is newer than the list",
      ];
      const each = (isPossible: boolean) =>
        Object.fromEntries(names.map((name) => [name, isPossible]));
      expect(answer).toEqual({
        before: each(true),
        limits: "set",
        after: each(false),
        otherCalls: [],
        canReadTheTime: true,
        permitted: [
          "brk",
          "clock_getres",
          "clock_nanosleep",
          "close",
          "epoll_create1",
          "epoll_ctl",
          "epoll_pwait",
          "epoll_wait",
          "eventfd2",
          "exit",
          "exit_group",
          "fstat",
          "futex",
          "getpid",
          "getrandom",
          "gettid",
          "lseek",
          "madvise",
          "membarrier",
          "mmap",
          "mprotect",
          "mremap",
          "munmap",
          "nanosleep",
          "poll",
          "read",
          "readv",
          "recvfrom",
          "restart_syscall",
          "rseq",
          "rt_sigaction",
          "rt_sigprocmask",
          "rt_sigreturn",
          "sched_getaffinity",
          "sched_yield",
          "sendto",
          "set_robust_list",
          "shutdown",
          "sigaltstack",
          "write",
          "writev",
        ],
      });
    } finally {
      rmSync(place, { recursive: true });
    }
  },
);

test.skipIf(!hasLimits)(
  "[control:picture-process-real] the process that draws has its limits before the first byte of a picture arrives",
  async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "../src/picture-child.ts"),
        "100",
        "100",
        "100000",
      ],
      { stdin: "pipe", stdout: "ignore", stderr: "ignore" },
    );
    const valueOf = (pid: number, name: string, thread = pid) =>
      Number(
        new RegExp(`^${name}:\\s+(\\d+)$`, "m").exec(
          readFileSync(`/proc/${pid}/task/${thread}/status`, "utf8"),
        )?.[1],
      );
    const filters = valueOf(process.pid, "Seccomp_filters") + 1;
    try {
      const deadline = performance.now() + 5_000;
      while (
        performance.now() < deadline &&
        valueOf(child.pid, "Seccomp_filters") !== filters
      )
        await Bun.sleep(10);
      const threads = readdirSync(`/proc/${child.pid}/task`).map(Number);
      expect(threads.length).toBeGreaterThan(1);
      expect(
        threads.filter(
          (thread) =>
            valueOf(child.pid, "Seccomp_filters", thread) !== filters ||
            valueOf(child.pid, "NoNewPrivs", thread) !== 1,
        ),
      ).toEqual([]);
      expect(readFileSync(`/proc/${child.pid}/oom_score_adj`, "utf8")).toBe(
        "1000\n",
      );
      expect(() => readFileSync(`/proc/${child.pid}/environ`)).toThrow(
        "EACCES",
      );
      expect(child.exitCode).toBeNull();
    } finally {
      child.kill("SIGKILL");
    }
  },
);

test("[control:picture-process-first] a machine draws its first picture, and it says why it cannot", async () => {
  expect(await drawFirstPicture()).toEqual({ ok: true, value: null });
  const place = folder();
  try {
    for (const [source, reason] of [
      ["process.exit(3);", "The kernel refused the limits"],
      ["process.exit(1);", "could not read the built-in picture"],
      ["process.kill(process.pid, 'SIGKILL');", "stopped before"],
    ] as const) {
      const drawn = await drawFirstPicture(childWith(place, source));
      expect(drawn.ok ? "" : drawn.error).toContain(reason);
    }
  } finally {
    rmSync(place, { recursive: true });
  }
});

const answerOf = async (command: string[]): Promise<unknown> => {
  const run = Bun.spawn(command, { stdout: "pipe", stderr: "inherit" });
  const text = await new Response(run.stdout).text();
  return { exitCode: await run.exited, answer: JSON.parse(text || "null") };
};

test.skipIf(!hasLimits)(
  "[control:picture-process-kernel] the real process draws nothing on a kernel that refuses the limits",
  async () => {
    expect(
      await answerOf([
        process.execPath,
        join(import.meta.dir, "kernel-without-limits.ts"),
      ]),
    ).toEqual({
      exitCode: 0,
      answer: {
        isSet: true,
        drawn: {
          ok: false,
          error: "The kernel refused the limits of the picture process.",
        },
      },
    });
  },
);

test.skipIf(process.platform === "win32")(
  "[control:picture-process-start] the API stays alive when the picture process cannot start",
  async () => {
    expect(
      await answerOf([
        "sh",
        "-c",
        'ulimit -n 128; exec "$0" "$1"',
        process.execPath,
        join(import.meta.dir, "picture-without-descriptors.ts"),
      ]),
    ).toEqual({
      exitCode: 0,
      answer: {
        ok: false,
        error: "The picture process stopped before its first picture.",
      },
    });
  },
);

for (const way of ["32-bit", "x32"])
  test.skipIf(!hasLimits)(
    `[control:picture-process-entries] a ${way} call ends the process, because its numbers mean different calls`,
    async () => {
      const probe = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "other-entries-probe.ts"),
          way,
        ],
        { stdout: "pipe", stderr: "ignore" },
      );
      expect(await new Response(probe.stdout).text()).toBe("set");
      await probe.exited;
      expect(probe.signalCode).toBe("SIGSYS");
    },
  );

test("[control:picture-process-bounds] the process gets no setting of the API, it cannot refuse its end, and a cut picture never counts", async () => {
  const place = folder();
  const draw = async (source: string, timeoutMs = 5_000) => {
    const drawn = await Effect.runPromise(
      Effect.result(
        createPictureMaker({ child: childWith(place, source), timeoutMs }).make(
          {
            key: "a",
            bytes: new Uint8Array(8),
            form: { longestSide: 10, maxBytes: null },
            shape: { width: 10, height: 10 },
          },
        ),
      ),
    );
    if (drawn._tag === "Failure") return drawn.failure._tag;
    const { length } = drawn.success;
    return length > 100 ? length : Buffer.from(drawn.success).toString();
  };
  try {
    expect(
      await draw("process.stdout.write(Object.keys(process.env).join(' '));"),
    ).toBe("NODE_ENV");
    expect(
      await draw(
        "process.on('SIGTERM', () => {}); setTimeout(() => process.exit(1), 4_000);",
        500,
      ),
    ).toBe("StorageUnavailable");
    const write = (bytes: number) =>
      draw(`await Bun.write(Bun.stdout, 'x'.repeat(${bytes}));`);
    expect(await write(8_000_000)).toBe(8_000_000);
    for (let turn = 0; turn < 5; turn += 1)
      expect(await write(8_000_001)).toBe("StorageUnavailable");
  } finally {
    rmSync(place, { recursive: true });
  }
});

test("[control:picture-process-refused] without its limits, the process draws nothing, and the reader can try again", async () => {
  const place = folder();
  try {
    const maker = createPictureMaker({
      child: childWith(place, "process.exit(3);"),
    });
    const picture = await Effect.runPromise(
      Effect.result(
        maker.make({
          key: "a",
          bytes: new Uint8Array(8),
          form: { longestSide: 10, maxBytes: null },
          shape: { width: 10, height: 10 },
        }),
      ),
    );
    expect(picture).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "StorageUnavailable" },
    });
    expect(maker.find("a")).toBeUndefined();
  } finally {
    rmSync(place, { recursive: true });
  }
});

test("[control:picture-process-formats] each format that Nech shows becomes the same picture inside the limits", async () => {
  const width = 640;
  const height = 480;
  const row = width * 3;
  const bmp = Buffer.alloc(54 + row * height);
  bmp.write("BM", 0, "latin1");
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  for (let at = 54; at < bmp.length; at += 1) bmp[at] = (at * 7) % 251;
  const image = () => new Bun.Image(bmp);
  const gif = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  const formats: Record<string, Uint8Array> = {
    bmp,
    gif,
    jpeg: await image().jpeg({ quality: 90 }).bytes(),
    "jpeg in more than one scan": await image()
      .jpeg({ quality: 90, progressive: true })
      .bytes(),
    png: await image().png().bytes(),
    webp: await image().webp({ quality: 90 }).bytes(),
  };
  const maker = createPictureMaker();
  for (const [name, bytes] of Object.entries(formats)) {
    const picture = await Effect.runPromise(
      maker.make({
        key: name,
        bytes,
        form: { longestSide: 200, maxBytes: null },
        shape: { width, height },
      }),
    );
    const small = await new Bun.Image(bytes)
      .resize(200, 200, { fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 1 })
      .bytes();
    const expected = await new Bun.Image(small).webp({ quality: 80 }).bytes();
    expect([name, Buffer.from(picture).equals(expected)]).toEqual([name, true]);
  }
});
