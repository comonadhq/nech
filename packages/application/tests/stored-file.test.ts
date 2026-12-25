import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { computeSha256Hex } from "@nech/auth";
import { StorageUnavailable } from "@nech/domain";
import { Effect, Fiber } from "effect";
import type { ArtefactObjectStoreService } from "../src/artefacts";
import { openStoredFile, readStoredText } from "../src/stored-file";

const PART_BYTES = 65_536;

function storeOf(bytes: Uint8Array, isEndless = false) {
  const opened: string[] = [];
  let sent = 0;
  let cancelled = 0;
  const refuse = () => Effect.die("no other call is expected");
  const store: ArtefactObjectStoreService = {
    ensurePrivateBucket: refuse,
    putObject: refuse,
    deleteObject: refuse,
    getObject: () =>
      Effect.sync(() => {
        opened.push("whole");
        return { bytes, contentType: null };
      }),
    openObjectStream: (_bucket, _key, _size, end) =>
      Effect.sync(() => {
        opened.push(end === undefined ? "parts" : "parts with an end");
        let at = 0;
        return new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              if (isEndless && at > 0) return new Promise(() => undefined);
              if (at >= bytes.length) return controller.close();
              controller.enqueue(bytes.slice(at, at + PART_BYTES));
              at += PART_BYTES;
              sent += PART_BYTES;
              return undefined;
            },
            cancel() {
              cancelled += 1;
            },
          },
          { highWaterMark: 0 },
        );
      }),
  };
  const file = {
    storageBucket: "artefacts",
    storageObjectKey: "file",
    sizeBytes: bytes.length,
    sha256: computeSha256Hex(bytes),
  };
  return { store, file, opened, sent: () => sent, cancelled: () => cancelled };
}

const large = new TextEncoder().encode("Stühle;240\n".repeat(200_000));

describe("[control:file-parts] A file on its way through the API", () => {
  test("a large file goes out in parts, after one check of all its bytes", async () => {
    const { store, file, opened, sent } = storeOf(large);
    const body = await Effect.runPromise(openStoredFile(store, file));
    if (body instanceof Uint8Array) throw new Error("expected parts");
    expect(opened).toEqual(["parts", "parts with an end"]);
    const checked = sent();
    const hash = createHash("sha256");
    let parts = 0;
    for await (const part of body) {
      hash.update(part);
      parts += 1;
      expect(sent() - checked).toBe(parts * PART_BYTES);
    }
    expect(hash.digest("hex")).toBe(file.sha256);
  });

  test("a small file goes out complete", async () => {
    const { store, file, opened } = storeOf(large.slice(0, 1_000));
    const body = await Effect.runPromise(openStoredFile(store, file));
    expect(body).toEqual(large.slice(0, 1_000));
    expect(opened).toEqual(["whole"]);
  });

  test("a file that changed in the store never starts to go out", async () => {
    for (const bytes of [large, large.slice(0, 1_000)]) {
      const { store, file } = storeOf(bytes);
      const changed = { ...file, sha256: "0".repeat(64) };
      expect(
        await Effect.runPromise(Effect.result(openStoredFile(store, changed))),
      ).toMatchObject({
        failure: {
          _tag: "StorageUnavailable",
          reason: "stored artefact integrity verification failed",
        },
      });
      expect(await Effect.runPromise(readStoredText(store, changed))).toEqual({
        _tag: "Changed",
      });
    }
  });

  test("a caller who breaks off stops the read of the store", async () => {
    const { store, file, cancelled } = storeOf(large, true);
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(openStoredFile(store, file));
        yield* Effect.sleep(20);
        yield* Fiber.interrupt(fiber);
      }),
    );
    expect(cancelled()).toBe(1);
  });

  test("a store that does not answer gives one clear failure", async () => {
    const { store, file } = storeOf(large);
    const noAnswer = Effect.fail(new StorageUnavailable({ reason: "no" }));
    const broken = { ...store, openObjectStream: () => noAnswer };
    const failure = { failure: { _tag: "StorageUnavailable" } };
    expect(
      await Effect.runPromise(Effect.result(openStoredFile(broken, file))),
    ).toMatchObject(failure);
    expect(
      await Effect.runPromise(Effect.result(readStoredText(broken, file))),
    ).toMatchObject(failure);
  });
});

describe("[control:file-parts-text] The start of a large text", () => {
  test("it ends between two letters and says that more follows", async () => {
    for (const shift of ["", "a", "ab", "abc"]) {
      const bytes = new TextEncoder().encode(shift + "ü€".repeat(400_000));
      const { store, file, opened } = storeOf(bytes);
      const read = await Effect.runPromise(readStoredText(store, file));
      if (read._tag !== "Text") throw new Error("expected a text");
      expect(read.truncated).toBe(true);
      expect(opened).toEqual(["parts"]);
      const start = new TextEncoder().encode(read.text);
      expect(start).toEqual(bytes.slice(0, start.length));
      expect(65_536 - start.length).toBeLessThan(3);
    }
  });

  test("a wrong byte at the far end, or a cut letter, makes it no text", async () => {
    for (const end of [
      [0xff, 0x61],
      [0xe2, 0x82],
    ]) {
      const bytes = new Uint8Array([...large.slice(0, 1_200_000), ...end]);
      const { store, file } = storeOf(bytes);
      expect(await Effect.runPromise(readStoredText(store, file))).toEqual({
        _tag: "NotUtf8",
      });
    }
  });
});
