import { deflateSync } from "node:zlib";
import { describe, expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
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

describe("[control:files-picture-maker] The child process that makes a small picture", () => {
  test("a photo becomes a WebP with its shape and without its notes", async () => {
    const maker = createPictureMaker();
    const jpeg = Buffer.from(await photo(1600, 900));
    const note = Buffer.from("\xff\xe1\0\x0eExif\0\0PLACE!", "latin1");
    const bytes = Buffer.concat([jpeg.subarray(0, 2), note, jpeg.subarray(2)]);
    const picture = await Effect.runPromise(
      maker.make({ tag: "a", bytes, longestSide: 640 }),
    );
    expect(await new Bun.Image(picture).metadata()).toEqual({
      width: 640,
      height: 360,
      format: "webp",
    });
    expect(Buffer.from(picture).includes("PLACE!")).toBe(false);
    expect(picture.length).toBeLessThan(jpeg.length);
  });

  test("a small picture does not get larger", async () => {
    const picture = await Effect.runPromise(
      createPictureMaker().make({
        tag: "a",
        bytes: await photo(120, 80),
        longestSide: 1024,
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
          createPictureMaker().make({ tag: "a", bytes, longestSide: 1024 }),
        ),
      );
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ArtefactNotAPicture" },
      });
    }
  });

  test("a process that needs too long is no fault of the picture", async () => {
    const maker = createPictureMaker({ timeoutMs: 1 });
    const result = await Effect.runPromise(
      Effect.result(
        maker.make({
          tag: "a",
          bytes: await photo(1600, 900),
          longestSide: 640,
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
          createPictureMaker().make({ tag: "a", bytes, longestSide: 2048 }),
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
      createPictureMaker().make({ tag: "x", bytes, longestSide: 300 }),
    );
    const maker = createPictureMaker({ maxRememberedBytes: one.length * 2 });
    for (const tag of ["a", "b"]) {
      await Effect.runPromise(maker.make({ tag, bytes, longestSide: 300 }));
    }
    expect(maker.find("a")).toEqual(one);
    await Effect.runPromise(maker.make({ tag: "c", bytes, longestSide: 300 }));
    expect(maker.find("b")).toBeUndefined();
    expect(maker.find("a")).toEqual(one);
    expect(maker.find("c")).toEqual(one);
  });
});
