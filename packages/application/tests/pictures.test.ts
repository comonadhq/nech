import { describe, expect, test } from "bun:test";
import {
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
} from "@nech/auth";
import { Effect } from "effect";
import type { ArtefactObjectStoreService } from "../src/artefacts";
import { createPictureView, type PictureMakerService } from "../src/pictures";

const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(40);
  bytes.write("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", 0, "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return new Uint8Array(bytes);
};

function setUp(bytes: Uint8Array, detectedMimeType = "image/png") {
  const calls: string[] = [];
  const made = new Map<string, Uint8Array>();
  const refuse = () => Effect.die("no other call is expected");
  const objectStore: ArtefactObjectStoreService = {
    ensurePrivateBucket: refuse,
    putObject: refuse,
    deleteObject: refuse,
    getObject: () =>
      Effect.sync(() => {
        calls.push("read");
        return { bytes, contentType: null };
      }),
  };
  const maker: PictureMakerService = {
    find: (tag) => made.get(tag),
    make: ({ tag, longestSide }) =>
      Effect.sync(() => {
        calls.push(`make ${longestSide}`);
        const picture = Uint8Array.of(1, 2, 3);
        made.set(tag, picture);
        return picture;
      }),
  };
  const sha256 = computeSha256Hex(bytes);
  const resolved = {
    artefactId: generateArtefactId(),
    versionId: generateArtefactVersionId(),
    versionNumber: 1,
    storageBucket: "artefacts",
    storageObjectKey: "key",
    filename: "window.png",
    declaredMimeType: detectedMimeType,
    detectedMimeType,
    sizeBytes: bytes.length,
    sha256,
  };
  return {
    calls,
    resolved,
    sha256,
    view: createPictureView(objectStore, maker),
  };
}

describe("[control:files-picture-view] A small picture of a file", () => {
  test("Nech reads the file one time for each size", async () => {
    const { calls, resolved, sha256, view } = setUp(png(3000, 2000));
    const show = (size: "chat" | "full") =>
      Effect.runPromise(view(resolved, size, null));
    expect(await show("chat")).toEqual({
      _tag: "Picture",
      tag: `${sha256}-1024`,
      bytes: Uint8Array.of(1, 2, 3),
    });
    await show("chat");
    await show("full");
    expect(calls).toEqual(["read", "make 1024", "read", "make 2048"]);
  });

  test("twenty readers at the same moment cause one picture", async () => {
    const { calls, resolved, view } = setUp(
      new Uint8Array(Buffer.concat([png(9, 9), Buffer.alloc(4_000_000)])),
    );
    await Effect.runPromise(
      Effect.all(
        Array.from({ length: 20 }, () => view(resolved, "chat", null)),
        { concurrency: "unbounded" },
      ),
    );
    expect(calls).toEqual(["read", "make 1024"]);
  });

  test("a reader who has the picture gets no bytes, and Nech reads no file", async () => {
    const { calls, resolved, sha256, view } = setUp(png(30, 20));
    expect(
      await Effect.runPromise(view(resolved, "chat", `${sha256}-1024`)),
    ).toEqual({ _tag: "Unchanged", tag: `${sha256}-1024` });
    expect(calls).toEqual([]);
    const other = await Effect.runPromise(
      view(resolved, "full", `${sha256}-1024`),
    );
    expect(other._tag).toBe("Picture");
  });

  test.each([
    ["a PDF", png(30, 20), "application/pdf"],
    ["a drawing with scripts", png(30, 20), "image/svg+xml"],
    ["a picture with too many points", png(20_000, 20_000), "image/png"],
  ])("%s never reaches the maker", async (_name, bytes, type) => {
    const { calls, resolved, view } = setUp(bytes, type);
    const result = await Effect.runPromise(
      Effect.result(view(resolved, "chat", null)),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "ArtefactNotAPicture" },
    });
    expect(calls.filter((call) => call.startsWith("make"))).toEqual([]);
  });

  test("a file that changed in the storage does not show", async () => {
    const { calls, resolved, view } = setUp(png(30, 20));
    const result = await Effect.runPromise(
      Effect.result(
        view({ ...resolved, sha256: "0".repeat(64) }, "chat", null),
      ),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "StorageUnavailable" },
    });
    expect(calls).toEqual(["read"]);
  });
});
