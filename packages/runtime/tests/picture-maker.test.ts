import { deflateSync } from "node:zlib";
import { describe, expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { createMemoryShares } from "../src/memory-shares";
import { createPictureMaker } from "../src/picture-maker";

const source = (width: number, height: number) => {
  const row = Math.ceil((width * 3) / 4) * 4;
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
  return new Uint8Array(bmp);
};
const photo = (width: number, height: number) =>
  new Bun.Image(source(width, height)).jpeg({ quality: 90 }).bytes();

const LARGEST = { width: 10_000, height: 5_000 };

describe("[control:files-picture-maker] The child process that makes a small picture", () => {
  test("a photo becomes a WebP with its shape and without its notes", async () => {
    const maker = createPictureMaker();
    const jpeg = Buffer.from(await photo(1600, 900));
    const note = Buffer.from("\xff\xe1\0\x0eExif\0\0PLACE!", "latin1");
    const bytes = Buffer.concat([jpeg.subarray(0, 2), note, jpeg.subarray(2)]);
    const picture = await Effect.runPromise(
      maker.make({
        key: "a",
        bytes,
        form: { longestSide: 640, maxBytes: null },
        shape: LARGEST,
      }),
    );
    expect(await new Bun.Image(picture).metadata()).toEqual({
      width: 640,
      height: 360,
      format: "webp",
    });
    expect(Buffer.from(picture).includes("PLACE!")).toBe(false);
    expect(picture.length).toBeLessThan(jpeg.length);
  });

  test("a picture gives its memory back when it is done, fails or finds none", async () => {
    const shares = createMemoryShares({ limitBytes: 100, longestWaitMs: 20 });
    const maker = createPictureMaker({ shares });
    const run = <A, E>(work: Effect.Effect<A, E>) =>
      Effect.runPromise(Effect.result(maker.withMemory(80, work)));
    expect(await run(Effect.succeed("picture"))).toMatchObject({
      _tag: "Success",
      success: "picture",
    });
    expect(await run(Effect.fail("broken"))).toMatchObject({
      _tag: "Failure",
      failure: "broken",
    });
    const all = await shares.take(100);
    expect(await run(Effect.die("must not start"))).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "StorageUnavailable" },
    });
    all?.release();
    expect(await shares.take(100)).not.toBeNull();
  });

  test("the next picture starts only after the work of the first one", async () => {
    const shares = createMemoryShares({ limitBytes: 100 });
    const maker = createPictureMaker({ shares });
    const order: string[] = [];
    const draw = (name: string) =>
      Effect.runPromise(
        maker.withMemory(
          60,
          Effect.gen(function* () {
            order.push(`${name} starts`);
            yield* Effect.sleep(10);
            order.push(`${name} ends`);
          }),
        ),
      );
    await Promise.all([draw("first"), draw("second")]);
    expect(order).toEqual([
      "first starts",
      "first ends",
      "second starts",
      "second ends",
    ]);
  });

  test("a reader who leaves frees the queue at once, at each moment of the wait", async () => {
    const shares = createMemoryShares({ limitBytes: 100 });
    const maker = createPictureMaker({ shares });
    const first = await shares.take(60);
    const reader = Effect.runFork(maker.withMemory(80, Effect.never));
    await Bun.sleep(5);
    const started = performance.now();
    const other = shares.take(30);
    await Effect.runPromise(Fiber.interrupt(reader));
    (await other)?.release();
    expect(performance.now() - started).toBeLessThan(1_000);
    first?.release();
    for (let round = 0; round < 300; round += 1) {
      const holder = await shares.take(100);
      const leaves = Effect.runFork(maker.withMemory(100, Effect.never));
      await Promise.resolve();
      holder?.release();
      for (let step = 0; step < round % 7; step += 1) await Promise.resolve();
      await Effect.runPromise(Fiber.interrupt(leaves));
    }
    expect(await shares.take(100)).not.toBeNull();
  });

  test("a file that opens larger than its head says shows no picture", async () => {
    const bytes = await photo(1600, 900);
    const result = await Effect.runPromise(
      Effect.result(
        createPictureMaker().make({
          key: "a",
          bytes,
          form: { longestSide: 640, maxBytes: null },
          shape: { width: 1600, height: 899 },
        }),
      ),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "ArtefactNotAPicture" },
    });
  });

  test("a small picture does not get larger", async () => {
    const picture = await Effect.runPromise(
      createPictureMaker().make({
        key: "a",
        bytes: await photo(120, 80),
        form: { longestSide: 1024, maxBytes: null },
        shape: LARGEST,
      }),
    );
    expect(await new Bun.Image(picture).metadata()).toMatchObject({
      width: 120,
      height: 80,
    });
  });

  test("a picture with 400 million points and a text both fail with no picture", async () => {
    const chunk = (type: string, body: Buffer) => {
      const content = Buffer.concat([Buffer.from(type, "latin1"), body]);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length);
      const sum = Buffer.alloc(4);
      sum.writeUInt32BE(Bun.hash.crc32(content));
      return Buffer.concat([size, content, sum]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(20_000, 0);
    head.writeUInt32BE(20_000, 4);
    head.set([8, 2, 0, 0, 0], 8);
    const bomb = Buffer.concat([
      Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
      chunk("IHDR", head),
      chunk("IDAT", deflateSync(Buffer.alloc(1_000_000))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    for (const bytes of [bomb, Buffer.from("no picture"), Buffer.alloc(0)]) {
      const result = await Effect.runPromise(
        Effect.result(
          createPictureMaker().make({
            key: "a",
            bytes,
            form: { longestSide: 1024, maxBytes: null },
            shape: LARGEST,
          }),
        ),
      );
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ArtefactNotAPicture" },
      });
    }
  });

  test("a picture for an AI stays below its limit, also when it is full of noise", async () => {
    const pixels = 1500 * 1000 * 3;
    const noise = Buffer.alloc(54 + pixels);
    source(4, 4)
      .slice(0, 54)
      .forEach((byte, at) => noise.writeUInt8(byte, at));
    noise.writeUInt32LE(noise.length, 2);
    noise.writeInt32LE(1500, 18);
    noise.writeInt32LE(1000, 22);
    crypto.getRandomValues(noise.subarray(54, 54 + 65_536));
    for (let at = 54 + 65_536; at < noise.length; at += 1) {
      noise[at] = (noise[at - 65_536] ?? 0) ^ (at * 31);
    }
    const maker = createPictureMaker();
    const [chat, ai] = await Promise.all(
      [null, 110_000].map((maxBytes) =>
        Effect.runPromise(
          maker.make({
            key: String(maxBytes),
            bytes: new Uint8Array(noise),
            form: { longestSide: 1024, maxBytes },
            shape: LARGEST,
          }),
        ),
      ),
    );
    expect(chat?.length).toBeGreaterThan(110_000);
    expect(ai?.length).toBeLessThanOrEqual(110_000);
    const { width, height } = await new Bun.Image(
      ai ?? new Uint8Array(),
    ).metadata();
    expect(width / height).toBeCloseTo(1.5, 1);
  });

  test("a process that needs too long is no fault of the picture", async () => {
    const maker = createPictureMaker({ timeoutMs: 1 });
    const result = await Effect.runPromise(
      Effect.result(
        maker.make({
          key: "a",
          bytes: await photo(1600, 900),
          form: { longestSide: 640, maxBytes: null },
          shape: LARGEST,
        }),
      ),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "StorageUnavailable" },
    });
  });

  test("a reader who goes away stops the child process", async () => {
    const bytes = await photo(4000, 3000);
    const started = performance.now();
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          createPictureMaker().make({
            key: "a",
            bytes,
            form: { longestSide: 2048, maxBytes: null },
            shape: LARGEST,
          }),
        );
        yield* Effect.sleep(5);
        yield* Fiber.interrupt(fiber);
      }),
    );
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  test("Nech remembers the last pictures and stays below its limit", async () => {
    const bytes = await photo(300, 200);
    const one = await Effect.runPromise(
      createPictureMaker().make({
        key: "x",
        bytes,
        form: { longestSide: 300, maxBytes: null },
        shape: LARGEST,
      }),
    );
    const maker = createPictureMaker({ maxRememberedBytes: one.length * 2 });
    for (const tag of ["a", "b"]) {
      await Effect.runPromise(
        maker.make({
          key: tag,
          bytes,
          form: { longestSide: 300, maxBytes: null },
          shape: LARGEST,
        }),
      );
    }
    expect(maker.find("a")).toEqual(one);
    await Effect.runPromise(
      maker.make({
        key: "c",
        bytes,
        form: { longestSide: 300, maxBytes: null },
        shape: LARGEST,
      }),
    );
    expect(maker.find("b")).toBeUndefined();
    expect(maker.find("a")).toEqual(one);
    expect(maker.find("c")).toEqual(one);
  });
});
