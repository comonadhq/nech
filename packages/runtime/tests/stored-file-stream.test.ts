import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { parseConfiguredStorageOrigin } from "../src/egress";
import { makeArtefactObjectStoreService } from "../src/rls";
import { createSupabaseArtefactObjectStore } from "../src/storage-client";

test("[control:file-parts-end] a caller who leaves before the store answers ends the connection to the store", async () => {
  const { promise: isAsked, resolve: asked } = Promise.withResolvers<void>();
  const { promise: isLeft, resolve: left } = Promise.withResolvers<void>();
  using slowStore = Bun.serve({
    port: 0,
    fetch: (request) => {
      request.signal.addEventListener("abort", () => left());
      asked();
      return new Promise<Response>(() => undefined);
    },
  });
  const origin = parseConfiguredStorageOrigin(
    `http://127.0.0.1:${slowStore.port}`,
    { nodeEnv: "test" },
  );
  if (!origin.ok) throw new Error(origin.error.reason);
  const store = makeArtefactObjectStoreService(
    createSupabaseArtefactObjectStore({
      origin: origin.value,
      serviceRoleKey: "key",
    }),
  );
  const open = store.openObjectStream?.("artefacts", "file", 2_000_000);
  if (open === undefined) throw new Error("expected a store with streams");
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(open);
      yield* Effect.promise(() => isAsked);
      yield* Fiber.interrupt(fiber);
      yield* Effect.promise(() => isLeft);
    }),
  );
  expect(
    await Promise.race([isLeft.then(() => "ended"), Bun.sleep(1_000)]),
  ).toBe("ended");
});
