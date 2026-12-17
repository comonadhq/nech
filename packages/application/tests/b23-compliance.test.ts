import { parseWorkspaceId } from "@nech/auth";
import {
  ComplianceObjectStore,
  purgeWorkspaceStorage,
  type ComplianceStorage,
} from "../src/compliance";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { publishWorkspaceExport } from "../src/compliance";

test("a lost completion reply keeps the published attempt", async () => {
  const calls: string[] = [];
  const outcome = await Effect.runPromise(
    publishWorkspaceExport({
      put: async () => {
        calls.push("put");
      },
      complete: async () => {
        calls.push("complete");
        throw new Error("lost reply");
      },
      fail: async () => {
        calls.push("fail");
        return "already_published";
      },
      remove: async () => {
        calls.push("delete");
      },
    }),
  );
  expect(outcome).toBe("already_published");
  expect(calls).toEqual(["put", "complete", "fail"]);
});

test("a second lost reply leaves the attempt for the prefix sweep", async () => {
  const calls: string[] = [];
  const outcome = await Effect.runPromiseExit(
    publishWorkspaceExport({
      put: async () => {
        calls.push("put");
      },
      complete: async () => {
        calls.push("complete");
        throw new Error("lost reply");
      },
      fail: async () => {
        calls.push("fail");
        throw new Error("second lost reply");
      },
      remove: async () => {
        calls.push("delete");
      },
    }),
  );
  expect(outcome._tag).toBe("Failure");
  expect(calls).toEqual(["put", "complete", "fail"]);
});

test("a failed storage delete keeps its key for the next workspace purge", async () => {
  const parsed = parseWorkspaceId("20000000-0000-4000-8000-000000000001");
  if (!parsed.ok) throw new Error("invalid workspace fixture");
  const workspace = parsed.value;
  const keys = new Set(["a", "b"]);
  const calls: string[] = [];
  let refuse = true;
  const store: ComplianceStorage<{ readonly _tag: "StorageUnavailable" }> = {
    async listObjects(bucket) {
      return {
        ok: true,
        value:
          bucket === "artefacts"
            ? [...keys].map((name) => ({ name, folder: false }))
            : [],
      };
    },
    async deleteObject(bucket, key) {
      calls.push(bucket + "/" + key);
      if (refuse && key === workspace + "/b")
        return { ok: false, error: { _tag: "StorageUnavailable" } };
      keys.delete(key.slice(workspace.length + 1));
      return { ok: true, value: undefined };
    },
  };
  const purge = purgeWorkspaceStorage(workspace).pipe(
    Effect.provideService(ComplianceObjectStore, store),
  );
  expect((await Effect.runPromiseExit(purge))._tag).toBe("Failure");
  expect([...keys]).toEqual(["b"]);
  refuse = false;
  expect(await Effect.runPromise(purge)).toBe(1);
  expect(calls).toEqual([
    "artefacts/" + workspace + "/a",
    "artefacts/" + workspace + "/b",
    "artefacts/" + workspace + "/b",
  ]);
});
