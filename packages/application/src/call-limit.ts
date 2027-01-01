import {
  gcraDecide,
  RateLimited,
  retryAfterSeconds,
  type GcraPolicy,
} from "@nech/domain";
import { Clock, Effect } from "effect";

export function createCallLimit(
  policy: GcraPolicy,
): (caller: string) => Effect.Effect<void, RateLimited> {
  const nextTimes = new Map<string, number>();
  return (caller) =>
    Effect.flatMap(Clock.currentTimeMillis, (nowMs) => {
      for (const [known, nextTime] of nextTimes) {
        if (nextTime > nowMs) break;
        nextTimes.delete(known);
      }
      const decision = gcraDecide({
        tatMs: nextTimes.get(caller) ?? null,
        nowMs,
        policy,
      });
      if (decision.allowed) {
        nextTimes.delete(caller);
        nextTimes.set(caller, decision.nextTatMs);
        return Effect.void;
      }
      const seconds = retryAfterSeconds(decision.retryAfterMs);
      return Effect.fail(
        new RateLimited({
          reason: `You looked at too many files in one minute. Wait ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
          retryAfterSeconds: seconds,
        }),
      );
    });
}
