import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { createCallLimit } from "../src/call-limit";

test("[control:files-ai-limit] one AI has its own number of calls, and the refusal says how long to wait", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const limit = createCallLimit({ limit: 60, windowMs: 60_000 });
      for (let call = 0; call < 60; call += 1) yield* limit("claude");
      expect(yield* Effect.result(limit("claude"))).toMatchObject({
        failure: {
          _tag: "RateLimited",
          reason: "You looked at too many files in one minute. Wait 1 second.",
          retryAfterSeconds: 1,
        },
      });
      yield* limit("gemini");
      yield* TestClock.adjust("1 second");
      yield* limit("claude");
      expect((yield* Effect.result(limit("claude")))._tag).toBe("Failure");
    }).pipe(Effect.provide(TestClock.layer())),
  ));
