import type { Forbidden, StorageUnavailable } from "@nech/domain";
import { Effect } from "effect";

export interface SweepCursor<Id extends string> {
  readonly afterExpiresAt?: string | undefined;
  readonly afterId?: Id | undefined;
  readonly limit: number;
}

export interface SweepTarget<Id extends string> {
  readonly expiresAtCursor: string;
  readonly id: Id;
}

export interface SweepDueOptions<
  Target extends SweepTarget<Id>,
  Id extends string,
  Principal,
  Outcome,
> {
  readonly nowMs: () => number;
  readonly deadlineMs: number;
  readonly pageSize: number;
  readonly listPage: (
    cursor: SweepCursor<Id>,
  ) => Effect.Effect<readonly Target[], StorageUnavailable>;
  readonly authorize: (
    target: Target,
  ) => Effect.Effect<Principal, Forbidden | StorageUnavailable>;
  readonly expire: (
    principal: Principal,
    target: Target,
  ) => Effect.Effect<Outcome, StorageUnavailable>;
  readonly onOutcome: (outcome: Outcome) => void;
  readonly onTargetError?:
    | ((target: Target, error: Forbidden | StorageUnavailable) => void)
    | undefined;
}

export interface SweepDueSummary {
  readonly scanned: number;
  readonly stoppedBy: "drained" | "deadline";
}

export function sweepDue<
  Target extends SweepTarget<Id>,
  Id extends string,
  Principal,
  Outcome,
>(
  options: SweepDueOptions<Target, Id, Principal, Outcome>,
): Effect.Effect<SweepDueSummary, StorageUnavailable> {
  return Effect.gen(function* () {
    let scanned = 0;
    let stoppedBy: "drained" | "deadline" = "drained";
    let afterExpiresAt: string | undefined;
    let afterId: Id | undefined;

    while (true) {
      if (options.nowMs() >= options.deadlineMs) {
        stoppedBy = "deadline";
        break;
      }

      const page = yield* options.listPage({
        ...(afterExpiresAt !== undefined && afterId !== undefined
          ? { afterExpiresAt, afterId }
          : {}),
        limit: options.pageSize,
      });
      if (page.length === 0) {
        stoppedBy = "drained";
        break;
      }

      for (const target of page) {
        if (options.nowMs() >= options.deadlineMs) {
          stoppedBy = "deadline";
          break;
        }
        scanned += 1;
        const outcome = yield* options.authorize(target).pipe(
          Effect.flatMap((principal) => options.expire(principal, target)),
          Effect.catch((error) => {
            options.onTargetError?.(target, error);
            return Effect.succeed<Outcome | null>(null);
          }),
        );
        if (outcome === null) {
          continue;
        }
        options.onOutcome(outcome);
      }

      if (stoppedBy === "deadline") {
        break;
      }
      const last = page[page.length - 1];
      if (page.length < options.pageSize || last === undefined) {
        stoppedBy = "drained";
        break;
      }
      afterExpiresAt = last.expiresAtCursor;
      afterId = last.id;
    }

    return { scanned, stoppedBy };
  });
}
