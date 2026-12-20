import { describe, expect, test } from "bun:test";
import {
  commitThreadRefreshProgress,
  initialThreadRefreshProgress,
  planThreadRefreshFetch,
  recordThreadLoadedFloor,
  requestThreadDrain,
  type ThreadRefreshProgressState,
} from "../src/lib/list-sync";

describe("ThreadDrawer refresh progress state machine", () => {
  test("[control:td-refresh-laws] enforces non-commit identity, commit idempotence, superseded load-more preservation, and bounded state-space invariants", () => {
    const init = initialThreadRefreshProgress();
    expect(init).toEqual({
      pendingLoadMoreTarget: 0,
      drainRequestTicket: 0,
      drainDoneTicket: 0,
    });

    const tick1Plan = planThreadRefreshFetch(init, {
      loadedCount: 100,
      wasLoadingMore: true,
    });
    expect(tick1Plan.targetLoadedCount).toBe(200);
    expect(tick1Plan.shouldDrainToTail).toBe(false);
    expect(tick1Plan.nextState.pendingLoadMoreTarget).toBe(200);

    const rejectedGuards = [
      {
        activeTick: 2,
        completedTick: 1,
        isFetching: false,
        isError: false,
        isPlaceholderData: false,
        identityMatches: true,
      },
      {
        activeTick: 1,
        completedTick: 1,
        isFetching: true,
        isError: false,
        isPlaceholderData: false,
        identityMatches: true,
      },
      {
        activeTick: 1,
        completedTick: 1,
        isFetching: false,
        isError: true,
        isPlaceholderData: false,
        identityMatches: true,
      },
      {
        activeTick: 1,
        completedTick: 1,
        isFetching: false,
        isError: false,
        isPlaceholderData: true,
        identityMatches: true,
      },
      {
        activeTick: 1,
        completedTick: 1,
        isFetching: false,
        isError: false,
        isPlaceholderData: false,
        identityMatches: false,
      },
    ] as const;

    for (const guard of rejectedGuards) {
      const unchanged = commitThreadRefreshProgress(tick1Plan.nextState, {
        ...guard,
        mergedCount: 101,
        hasMore: false,
        pageError: null,
        fulfilledDrainTicket: 1,
      });
      expect(unchanged).toBe(tick1Plan.nextState);
    }

    const tick2Plan = planThreadRefreshFetch(tick1Plan.nextState, {
      loadedCount: 100,
      wasLoadingMore: false,
    });
    expect(tick2Plan.targetLoadedCount).toBe(200);
    expect(tick2Plan.nextState.pendingLoadMoreTarget).toBe(200);

    const committed = commitThreadRefreshProgress(tick2Plan.nextState, {
      activeTick: 2,
      completedTick: 2,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 101,
      hasMore: false,
      pageError: null,
      fulfilledDrainTicket: 0,
    });
    expect(committed.pendingLoadMoreTarget).toBe(0);

    const committedTwice = commitThreadRefreshProgress(committed, {
      activeTick: 2,
      completedTick: 2,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 101,
      hasMore: false,
      pageError: null,
      fulfilledDrainTicket: 0,
    });
    expect(committedTwice).toBe(committed);

    const visited = new Map<string, ThreadRefreshProgressState>();
    const queue: ThreadRefreshProgressState[] = [init];
    const keyOf = (s: ThreadRefreshProgressState) =>
      `${s.pendingLoadMoreTarget}:${s.drainRequestTicket}:${s.drainDoneTicket}`;
    visited.set(keyOf(init), init);

    while (queue.length > 0) {
      const state = queue.shift();
      if (state === undefined) break;
      expect(state.pendingLoadMoreTarget).toBeGreaterThanOrEqual(0);
      expect(state.drainDoneTicket).toBeGreaterThanOrEqual(0);
      expect(state.drainDoneTicket).toBeLessThanOrEqual(
        state.drainRequestTicket,
      );

      const candidates: ThreadRefreshProgressState[] = [];
      for (const wasLoadingMore of [false, true]) {
        const planned = planThreadRefreshFetch(state, {
          loadedCount: 100,
          wasLoadingMore,
        });
        expect(planned.nextState.pendingLoadMoreTarget).toBeGreaterThanOrEqual(
          state.pendingLoadMoreTarget,
        );
        expect(planned.nextState.drainDoneTicket).toBe(state.drainDoneTicket);
        candidates.push(planned.nextState);
      }
      if (state.drainRequestTicket < 2) {
        candidates.push(requestThreadDrain(state));
      }
      candidates.push(recordThreadLoadedFloor(state, 101));
      candidates.push(
        commitThreadRefreshProgress(state, {
          activeTick: 2,
          completedTick: 1,
          isFetching: false,
          isError: false,
          isPlaceholderData: false,
          identityMatches: true,
          mergedCount: 101,
          hasMore: false,
          pageError: null,
          fulfilledDrainTicket: state.drainRequestTicket,
        }),
      );
      candidates.push(
        commitThreadRefreshProgress(state, {
          activeTick: 2,
          completedTick: 2,
          isFetching: false,
          isError: false,
          isPlaceholderData: false,
          identityMatches: true,
          mergedCount: 100,
          hasMore: true,
          pageError: "Transient 503",
          fulfilledDrainTicket: state.drainRequestTicket,
        }),
      );
      candidates.push(
        commitThreadRefreshProgress(state, {
          activeTick: 2,
          completedTick: 2,
          isFetching: false,
          isError: false,
          isPlaceholderData: false,
          identityMatches: true,
          mergedCount: 200,
          hasMore: false,
          pageError: null,
          fulfilledDrainTicket: state.drainRequestTicket,
        }),
      );

      for (const next of candidates) {
        const key = keyOf(next);
        if (!visited.has(key)) {
          visited.set(key, next);
          queue.push(next);
        }
      }
    }
    expect(visited.size).toBeGreaterThan(6);
  });

  test("[control:td-refresh-drain] preserves pending reply drain across superseded ticks, page errors, and concurrent second replies", () => {
    const afterReply1 = requestThreadDrain(initialThreadRefreshProgress());
    expect(afterReply1).toEqual({
      pendingLoadMoreTarget: 0,
      drainRequestTicket: 1,
      drainDoneTicket: 0,
    });

    const tick1Plan = planThreadRefreshFetch(afterReply1, {
      loadedCount: 100,
      wasLoadingMore: false,
    });
    expect(tick1Plan.shouldDrainToTail).toBe(true);
    expect(tick1Plan.drainTicket).toBe(1);

    const superseded = commitThreadRefreshProgress(tick1Plan.nextState, {
      activeTick: 2,
      completedTick: 1,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 101,
      hasMore: false,
      pageError: null,
      fulfilledDrainTicket: 1,
    });
    expect(superseded.drainDoneTicket).toBe(0);

    const pageErrorState = commitThreadRefreshProgress(superseded, {
      activeTick: 2,
      completedTick: 2,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 100,
      hasMore: true,
      pageError: "Page 2 failed",
      fulfilledDrainTicket: 1,
    });
    expect(pageErrorState.drainDoneTicket).toBe(0);

    const afterReply2 = requestThreadDrain(pageErrorState);
    const outOfBoundsTicket = commitThreadRefreshProgress(afterReply2, {
      activeTick: 3,
      completedTick: 3,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 102,
      hasMore: false,
      pageError: null,
      fulfilledDrainTicket: 99,
    });
    expect(outOfBoundsTicket.drainDoneTicket).toBe(0);

    const stillHasMore = commitThreadRefreshProgress(afterReply2, {
      activeTick: 3,
      completedTick: 3,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 101,
      hasMore: true,
      pageError: null,
      fulfilledDrainTicket: 1,
    });
    expect(stillHasMore.drainDoneTicket).toBe(0);

    const afterTicket1Commit = commitThreadRefreshProgress(afterReply2, {
      activeTick: 3,
      completedTick: 3,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 101,
      hasMore: false,
      pageError: null,
      fulfilledDrainTicket: 1,
    });
    expect(afterTicket1Commit.drainDoneTicket).toBe(1);
    const tick4Plan = planThreadRefreshFetch(afterTicket1Commit, {
      loadedCount: 101,
      wasLoadingMore: false,
    });
    expect(tick4Plan.shouldDrainToTail).toBe(true);
    expect(tick4Plan.drainTicket).toBe(2);

    const afterTicket2Commit = commitThreadRefreshProgress(
      tick4Plan.nextState,
      {
        activeTick: 4,
        completedTick: 4,
        isFetching: false,
        isError: false,
        isPlaceholderData: false,
        identityMatches: true,
        mergedCount: 102,
        hasMore: false,
        pageError: null,
        fulfilledDrainTicket: 2,
      },
    );
    expect(afterTicket2Commit.drainDoneTicket).toBe(2);
    expect(
      planThreadRefreshFetch(afterTicket2Commit, {
        loadedCount: 102,
        wasLoadingMore: false,
      }).shouldDrainToTail,
    ).toBe(false);
  });

  test("[control:td-refresh-floor] preserves loaded reply floor monotonically across pre-commit refreshes and clears on committed refresh", () => {
    const raised = recordThreadLoadedFloor(initialThreadRefreshProgress(), 101);
    expect(raised.pendingLoadMoreTarget).toBe(101);

    const neverLowered = recordThreadLoadedFloor(
      { ...raised, pendingLoadMoreTarget: 200 },
      101,
    );
    expect(neverLowered.pendingLoadMoreTarget).toBe(200);

    const refreshWithStaleDom = planThreadRefreshFetch(raised, {
      loadedCount: 100,
      wasLoadingMore: false,
    });
    expect(refreshWithStaleDom.targetLoadedCount).toBe(101);

    const preservedOnPageError = commitThreadRefreshProgress(
      refreshWithStaleDom.nextState,
      {
        activeTick: 1,
        completedTick: 1,
        isFetching: false,
        isError: false,
        isPlaceholderData: false,
        identityMatches: true,
        mergedCount: 100,
        hasMore: true,
        pageError: "Timeout on page 2",
        fulfilledDrainTicket: 0,
      },
    );
    expect(preservedOnPageError.pendingLoadMoreTarget).toBe(101);

    const clearedOnCommit = commitThreadRefreshProgress(preservedOnPageError, {
      activeTick: 2,
      completedTick: 2,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 101,
      hasMore: false,
      pageError: null,
      fulfilledDrainTicket: 0,
    });
    expect(clearedOnCommit.pendingLoadMoreTarget).toBe(0);
  });

  test("S1 regression: planThreadRefreshFetch saves loadedCount above pageSize so a page-2 error recovers on the next refresh", () => {
    const startPlan = planThreadRefreshFetch(initialThreadRefreshProgress(), {
      loadedCount: 101,
      wasLoadingMore: false,
    });
    expect(startPlan.targetLoadedCount).toBe(101);
    expect(startPlan.nextState.pendingLoadMoreTarget).toBe(101);

    const afterPage2Error = commitThreadRefreshProgress(startPlan.nextState, {
      activeTick: 1,
      completedTick: 1,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 100,
      hasMore: true,
      pageError: "Temporary 503",
      fulfilledDrainTicket: 0,
    });
    expect(afterPage2Error.pendingLoadMoreTarget).toBe(101);

    const retryPlan = planThreadRefreshFetch(afterPage2Error, {
      loadedCount: 100,
      wasLoadingMore: false,
    });
    expect(retryPlan.targetLoadedCount).toBe(101);

    const recovered = commitThreadRefreshProgress(retryPlan.nextState, {
      activeTick: 2,
      completedTick: 2,
      isFetching: false,
      isError: false,
      isPlaceholderData: false,
      identityMatches: true,
      mergedCount: 101,
      hasMore: false,
      pageError: null,
      fulfilledDrainTicket: 0,
    });
    expect(recovered.pendingLoadMoreTarget).toBe(0);
  });
});
