import { expect, test } from "bun:test";
import {
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
} from "@nech/auth";
import { Effect } from "effect";
import type { ArtefactObjectStoreService } from "../src/artefacts";
import { createTextPreviews } from "../src/text-preview";

test("[control:files-ai-limit] sixty calls for a large text hold two copies of it at most", async () => {
  const bytes = new TextEncoder().encode("chair;240\n".repeat(20_000));
  const refuse = () => Effect.die("no other call is expected");
  let held = 0;
  let most = 0;
  const objectStore: ArtefactObjectStoreService = {
    ensurePrivateBucket: refuse,
    putObject: refuse,
    deleteObject: refuse,
    getObject: () =>
      Effect.gen(function* () {
        held += 1;
        most = Math.max(most, held);
        yield* Effect.sleep(1);
        held -= 1;
        return { bytes, contentType: null };
      }),
  };
  const readText = createTextPreviews(objectStore);
  const file = {
    artefactId: generateArtefactId(),
    versionId: generateArtefactVersionId(),
    versionNumber: 1,
    storageBucket: "artefacts",
    storageObjectKey: "prices",
    filename: "prices.csv",
    declaredMimeType: "text/csv",
    detectedMimeType: "text/csv",
    sizeBytes: bytes.length,
    sha256: computeSha256Hex(bytes),
  };
  const read = await Effect.runPromise(
    Effect.forEach(Array.from({ length: 60 }), () => readText(file), {
      concurrency: "unbounded",
    }),
  );
  expect(most).toBe(2);
  expect(read[59]).toMatchObject({ _tag: "Text", truncated: true });
  expect(
    await Effect.runPromise(readText({ ...file, sha256: "0".repeat(64) })),
  ).toEqual({ _tag: "ChangedInStorage" });
});
