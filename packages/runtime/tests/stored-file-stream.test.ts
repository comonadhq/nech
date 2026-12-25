import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { parseConfiguredStorageOrigin } from "../src/egress";
import { makeArtefactObjectStoreService } from "../src/rls";
import { createSupabaseArtefactObjectStore } from "../src/storage-client";

type Store = ReturnType<typeof makeArtefactObjectStoreService>;

const reads: readonly [
  string,
  (store: Store) => Effect.Effect<unknown, unknown>,
][] = [
  [
    "in parts",
    (store) =>
      store.openObjectStream?.("artefacts", "file", 2_000_000) ??
      Effect.die("expected a store with streams"),
  ],
  [
    "of a complete file",
    (store) => store.getObject("artefacts", "file", 2_000_000),
  ],
];

test.each(reads)(
  "[control:file-parts-end] a caller who leaves during a read %s ends the connection to the store",
  async (_name, read) => {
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
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(read(store));
        yield* Effect.promise(() => isAsked);
        yield* Fiber.interrupt(fiber);
        yield* Effect.promise(() => isLeft);
      }),
    );
    expect(
      await Promise.race([isLeft.then(() => "ended"), Bun.sleep(1_000)]),
    ).toBe("ended");
  },
);
