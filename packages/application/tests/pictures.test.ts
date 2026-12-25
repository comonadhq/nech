import { describe, expect, test } from "bun:test";
import {
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  parseWorkspaceId,
  type WorkspaceId,
} from "@nech/auth";
import {
  ArtefactNotAPicture,
  PICTURE_FORMS,
  StorageUnavailable,
} from "@nech/domain";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import type {
  ArtefactObjectStoreService,
  ResolvedArtefactDownload,
} from "../src/artefacts";
import { createPictureViews, type PictureMakerService } from "../src/pictures";

const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(40);
  bytes.write("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", 0, "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return new Uint8Array(bytes);
};

function workspace(id: string): WorkspaceId {
  const parsed = parseWorkspaceId(id);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

const WORKSPACE = workspace("10000000-0000-4000-8000-000000000001");
const HOSTILE_WORKSPACE = workspace("10000000-0000-4000-8000-000000000002");
const THIRD_WORKSPACE = workspace("10000000-0000-4000-8000-000000000003");

function setUp(
  bytes: Uint8Array,
  detectedMimeType = "image/png",
  draw: (tag: string) => ReturnType<PictureMakerService["make"]> = () =>
    Effect.succeed(Uint8Array.of(1, 2, 3)),
) {
  const calls: string[] = [];
  const stored = new Map<string, Uint8Array>();
  const made = new Map<string, Uint8Array>();
  const refuse = () => Effect.die("no other call is expected");
  const objectStore: ArtefactObjectStoreService = {
    ensurePrivateBucket: refuse,
    putObject: refuse,
    deleteObject: refuse,
    getObject: (_bucket, key) =>
      Effect.suspend(() => {
        calls.push("read");
        const found = stored.get(key);
        return found === undefined
          ? Effect.die("the test stored no such file")
          : Effect.succeed({ bytes: found, contentType: null });
      }),
  };
  const asked: number[] = [];
  const maker: PictureMakerService = {
    withMemory: (bytes, work) => {
      asked.push(bytes);
      return work;
    },
    find: (key) => made.get(key),
    make: ({ key, form }) =>
      Effect.sync(() => calls.push(`make ${form.longestSide}`)).pipe(
        Effect.andThen(draw(key.split("/")[1] ?? "")),
        Effect.tap((picture) => Effect.sync(() => made.set(key, picture))),
      ),
  };
  const fileOf = (content: Uint8Array): ResolvedArtefactDownload => {
    const sha256 = computeSha256Hex(content);
    stored.set(sha256, content);
    return {
      artefactId: generateArtefactId(),
      versionId: generateArtefactVersionId(),
      versionNumber: 1,
      storageBucket: "artefacts",
      storageObjectKey: sha256,
      filename: "window.png",
      declaredMimeType: detectedMimeType,
      detectedMimeType,
      sizeBytes: content.length,
      sha256,
      picturePoints: null,
    };
  };
  const resolved = fileOf(bytes);
  const pictures = createPictureViews(objectStore, maker);
  return {
    asked,
    calls,
    fileOf,
    resolved,
    sha256: resolved.sha256,
    viewPicture: pictures.show,
    view: (
      file: ResolvedArtefactDownload,
      size: "chat" | "full",
      knownTag: string | null,
    ) =>
      pictures.show({
        workspaceId: WORKSPACE,
        resolved: file,
        form: PICTURE_FORMS[size],
        knownTag,
      }),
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
    const { calls, resolved, view } = setUp(png(9, 9));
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

describe("[control:files-picture-queue] The work for the pictures of many workspaces", () => {
  test("a file that no decoder can read costs one try, and a stopped process one try each minute", async () => {
    const refused = setUp(png(30, 20), "image/png", () =>
      Effect.fail(new ArtefactNotAPicture({ reason: "damaged" })),
    );
    const stopped = setUp(png(30, 20), "image/png", () =>
      Effect.fail(new StorageUnavailable({ reason: "stopped" })),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        for (const { resolved, view } of [refused, stopped]) {
          yield* Effect.result(view(resolved, "chat", null));
          yield* TestClock.adjust("59 seconds");
          const again = yield* Effect.result(view(resolved, "chat", null));
          expect(again._tag).toBe("Failure");
        }
        yield* TestClock.adjust("1 second");
        yield* Effect.result(refused.view(refused.resolved, "chat", null));
        yield* Effect.result(stopped.view(stopped.resolved, "chat", null));
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(refused.calls).toEqual(["read", "make 1024"]);
    expect(stopped.calls).toEqual(["read", "make 1024", "read", "make 1024"]);
  });

  test("a workspace whose files never end holds two places, and others still see their pictures", async () => {
    const slow = [png(30, 20), png(31, 20), png(32, 20)];
    const { calls, fileOf, viewPicture } = setUp(
      png(40, 20),
      "image/png",
      (tag) =>
        slow.some((bytes) => tag.startsWith(computeSha256Hex(bytes)))
          ? Effect.never
          : Effect.succeed(Uint8Array.of(1)),
    );
    const show = (workspaceId: WorkspaceId, bytes: Uint8Array) =>
      viewPicture({
        workspaceId,
        resolved: fileOf(bytes),
        form: PICTURE_FORMS.chat,
        knownTag: null,
      });
    await Effect.runPromise(
      Effect.gen(function* () {
        const busy = yield* Effect.forEach(slow, (bytes) =>
          Effect.forkChild(show(HOSTILE_WORKSPACE, bytes)),
        );
        yield* Effect.sleep(5);
        expect(calls.filter((call) => call !== "read")).toEqual([
          "make 1024",
          "make 1024",
        ]);
        const other = yield* show(WORKSPACE, png(40, 20));
        expect(other._tag).toBe("Picture");
        yield* Effect.forEach(busy, Fiber.interrupt);
        expect((yield* show(HOSTILE_WORKSPACE, png(41, 20)))._tag).toBe(
          "Picture",
        );
      }),
    );
  });

  test("request 61 of one workspace gets a clear refusal and does not wait", async () => {
    const { resolved, view } = setUp(
      png(30, 20),
      "image/png",
      () => Effect.never,
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        for (let place = 0; place < 60; place += 1) {
          yield* Effect.forkChild(view(resolved, "chat", null));
        }
        yield* Effect.sleep(5);
        expect(
          yield* Effect.result(view(resolved, "chat", null)),
        ).toMatchObject({ failure: { _tag: "StorageUnavailable" } });
      }),
    );
  });

  test("a view that is not ready after thirty seconds ends, and its place is free again", async () => {
    let calls = 0;
    const { resolved, view } = setUp(png(30, 20), "image/png", () => {
      calls += 1;
      return calls === 1 ? Effect.never : Effect.succeed(Uint8Array.of(1));
    });
    await Effect.runPromise(
      Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(
          Effect.result(view(resolved, "chat", null)),
        );
        yield* TestClock.adjust("30 seconds");
        expect(yield* Fiber.join(waiting)).toMatchObject({
          failure: { _tag: "StorageUnavailable" },
        });
        expect((yield* view(resolved, "chat", null))._tag).toBe("Picture");
      }).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("a workspace cannot learn that another one looked at the same picture", async () => {
    const { calls, resolved, viewPicture } = setUp(png(30, 20));
    for (const workspaceId of [WORKSPACE, WORKSPACE, HOSTILE_WORKSPACE]) {
      await Effect.runPromise(
        viewPicture({
          workspaceId,
          resolved,
          form: PICTURE_FORMS.chat,
          knownTag: null,
        }),
      );
    }
    expect(calls).toEqual(["read", "make 1024", "read", "make 1024"]);
  });

  test("a picture asks for the memory that it needs, and asks again only when it needs more", async () => {
    const progressive = Buffer.from([
      0xff, 0xd8, 0xff, 0xc2, 0, 11, 8, 0x07, 0xd0, 0x07, 0xd0, 1, 0, 0,
    ]);
    const cases = [
      { bytes: png(100, 100), type: "image/png", points: 10_000 },
      { bytes: png(4_000, 3_000), type: "image/png", points: null },
      { bytes: png(7_000, 7_000), type: "image/png", points: 49_000_000 },
      { bytes: progressive, type: "image/jpeg", points: 4_000_000 },
    ];
    const memory = [];
    for (const { bytes, type, points } of cases) {
      const { asked, resolved, view } = setUp(bytes, type);
      await Effect.runPromise(
        view({ ...resolved, picturePoints: points }, "chat", null),
      );
      memory.push(asked.map((each) => Math.round(each / 1_000_000)));
    }
    expect(memory).toEqual([[85], [150], [150, 330], [97, 117]]);
  });

  test("large pictures that wait leave the places to the small ones", async () => {
    const large = [7_000, 7_001, 7_002, 7_003].map((width) =>
      png(width, 7_000),
    );
    const { fileOf, viewPicture } = setUp(png(1, 1), "image/png", (tag) =>
      large.some((bytes) => tag.startsWith(computeSha256Hex(bytes)))
        ? Effect.never
        : Effect.succeed(Uint8Array.of(1)),
    );
    const show = (workspaceId: WorkspaceId, bytes: Uint8Array) =>
      viewPicture({
        workspaceId,
        resolved: fileOf(bytes),
        form: PICTURE_FORMS.chat,
        knownTag: null,
      });
    await Effect.runPromise(
      Effect.gen(function* () {
        for (const [index, bytes] of large.entries()) {
          yield* Effect.forkChild(
            show(index < 2 ? HOSTILE_WORKSPACE : WORKSPACE, bytes),
          );
        }
        yield* Effect.sleep(20);
        const shown = yield* Effect.forEach(
          [40, 41, 42].map((width) => png(width, 20)),
          (bytes) => show(THIRD_WORKSPACE, bytes),
          { concurrency: "unbounded" },
        );
        expect(shown.map(({ _tag }) => _tag)).toEqual([
          "Picture",
          "Picture",
          "Picture",
        ]);
      }),
    );
  });

  test("Nech makes one large picture at a time, and small ones beside it", async () => {
    let atWork = 0;
    let most = 0;
    const { fileOf, viewPicture } = setUp(png(1, 1), "image/png", () =>
      Effect.gen(function* () {
        atWork += 1;
        most = Math.max(most, atWork);
        yield* Effect.sleep(2);
        atWork -= 1;
        return Uint8Array.of(1);
      }),
    );
    const showAll = (files: readonly Uint8Array[]) =>
      Effect.runPromise(
        Effect.forEach(
          files,
          (bytes, index) =>
            viewPicture({
              workspaceId: index % 2 === 0 ? WORKSPACE : HOSTILE_WORKSPACE,
              resolved: fileOf(bytes),
              form: PICTURE_FORMS.chat,
              knownTag: null,
            }),
          { concurrency: "unbounded" },
        ),
      );
    await showAll([0, 1, 2, 3].map((more) => png(7_000 + more, 7_000)));
    expect(most).toBe(1);
    most = 0;
    await showAll([0, 1, 2, 3].map((more) => png(4_000 + more, 3_000)));
    expect(most).toBe(4);
  });
});
