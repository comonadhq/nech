import { describe, expect, test } from "bun:test";
import {
  beginEphemeralMutation,
  cancelEphemeralMutation,
  clearIssuedInviteLink,
  closeInviteSecretSession,
  consumeEphemeralMutation,
  EPHEMERAL_MUTATION_OPTIONS,
  initialEphemeralMutationState,
  initialInviteSecretSession,
  openInviteSecretSession,
  receiveIssuedInviteLink,
  resolveVisibleInviteSession,
  settleEphemeralMutation,
  type EphemeralMutationState,
} from "../src/lib/ephemeral-mutation";

describe("Ephemeral mutation handoff and invite secret session", () => {
  test("[control:mc-idem-slot] ref-handoff consumes payload once, clears on settlement, and enforces zero-retention options", () => {
    expect(EPHEMERAL_MUTATION_OPTIONS).toEqual({
      gcTime: 0,
      networkMode: "always",
    });

    const initial = initialEphemeralMutationState<{
      readonly idempotencyKey: string;
    }>();
    expect(initial).toEqual({
      run: {
        runSeq: 0,
        activeRunId: null,
        hasPendingPayload: false,
      },
      pendingPayload: null,
    });

    const started = beginEphemeralMutation(initial, {
      idempotencyKey: "idem-secret-1",
    });
    expect(started.accepted).toBe(true);
    if (!started.accepted) return;
    expect(started.runId).toBe(1);
    expect(started.state).toEqual({
      run: {
        runSeq: 1,
        activeRunId: 1,
        hasPendingPayload: true,
      },
      pendingPayload: { idempotencyKey: "idem-secret-1" },
    });

    const consumed = consumeEphemeralMutation(started.state, started.runId);
    expect(consumed.payload).toEqual({ idempotencyKey: "idem-secret-1" });
    expect(consumed.state).toEqual({
      run: {
        runSeq: 1,
        activeRunId: 1,
        hasPendingPayload: false,
      },
      pendingPayload: null,
    });

    const secondConsume = consumeEphemeralMutation(
      consumed.state,
      started.runId,
    );
    expect(secondConsume.payload).toBeNull();
    expect(secondConsume.state).toEqual(consumed.state);

    const settled = settleEphemeralMutation(consumed.state, started.runId);
    expect(settled.shouldResetMutation).toBe(true);
    expect(settled.state).toEqual({
      run: {
        runSeq: 1,
        activeRunId: null,
        hasPendingPayload: false,
      },
      pendingPayload: null,
    });

    const settledAgain = settleEphemeralMutation(settled.state, started.runId);
    expect(settledAgain.shouldResetMutation).toBe(false);
    expect(settledAgain.state).toEqual(settled.state);

    const earlySettle = settleEphemeralMutation(started.state, started.runId);
    expect(earlySettle.shouldResetMutation).toBe(true);
    expect(earlySettle.state.pendingPayload).toBeNull();
    expect(earlySettle.state.run.activeRunId).toBeNull();
    expect(earlySettle.state.run.hasPendingPayload).toBe(false);
  });

  test("[control:mc-cancel-reset] rejects overlapping starts and prevents cancelled or stale runs from consuming or resetting newer runs", () => {
    const started1 = beginEphemeralMutation(
      initialEphemeralMutationState<string>(),
      "idem-thread-a",
    );
    expect(started1.accepted).toBe(true);
    if (!started1.accepted) return;

    const overlap = beginEphemeralMutation(started1.state, "idem-overlap");
    expect(overlap).toEqual({ accepted: false, state: started1.state });

    const cancelled = cancelEphemeralMutation(started1.state);
    expect(cancelled.shouldResetMutation).toBe(true);
    expect(cancelled.state).toEqual({
      run: {
        runSeq: 2,
        activeRunId: null,
        hasPendingPayload: false,
      },
      pendingPayload: null,
    });

    const cancelIdle = cancelEphemeralMutation(cancelled.state);
    expect(cancelIdle).toEqual({
      shouldResetMutation: false,
      state: cancelled.state,
    });

    const started2 = beginEphemeralMutation(cancelled.state, "idem-thread-b");
    expect(started2.accepted).toBe(true);
    if (!started2.accepted) return;
    expect(started2.runId).toBe(3);

    const staleConsume = consumeEphemeralMutation(
      started2.state,
      started1.runId,
    );
    expect(staleConsume.payload).toBeNull();
    expect(staleConsume.state).toEqual(started2.state);

    const staleSettle = settleEphemeralMutation(started2.state, started1.runId);
    expect(staleSettle.shouldResetMutation).toBe(false);
    expect(staleSettle.state).toEqual(started2.state);

    const activeConsume = consumeEphemeralMutation(
      started2.state,
      started2.runId,
    );
    expect(activeConsume.payload).toBe("idem-thread-b");
    expect(activeConsume.state.pendingPayload).toBeNull();
    expect(activeConsume.state.run.hasPendingPayload).toBe(false);

    const activeSettle = settleEphemeralMutation(
      activeConsume.state,
      started2.runId,
    );
    expect(activeSettle.shouldResetMutation).toBe(true);
    expect(activeSettle.state).toEqual({
      run: {
        runSeq: 3,
        activeRunId: null,
        hasPendingPayload: false,
      },
      pendingPayload: null,
    });

    type Op =
      | { readonly kind: "begin"; readonly payload: string }
      | { readonly kind: "consume"; readonly runId: number }
      | { readonly kind: "settle"; readonly runId: number }
      | { readonly kind: "cancel" };

    const ops: readonly Op[] = [
      { kind: "begin", payload: "k1" },
      { kind: "begin", payload: "k2" },
      { kind: "consume", runId: 1 },
      { kind: "consume", runId: 2 },
      { kind: "settle", runId: 1 },
      { kind: "settle", runId: 2 },
      { kind: "cancel" },
    ];

    const visited = new Set<string>();
    const queue: Array<{
      readonly state: EphemeralMutationState<string>;
      readonly depth: number;
    }> = [{ state: initialEphemeralMutationState<string>(), depth: 0 }];

    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      const { state, depth } = current;

      expect(state.run.hasPendingPayload).toBe(state.pendingPayload !== null);
      if (state.run.activeRunId === null) {
        expect(state.pendingPayload).toBeNull();
      } else {
        expect(state.run.activeRunId).toBe(state.run.runSeq);
      }

      if (depth >= 4) continue;

      for (const op of ops) {
        let next: EphemeralMutationState<string>;
        switch (op.kind) {
          case "begin": {
            const res = beginEphemeralMutation(state, op.payload);
            if (state.run.activeRunId !== null) {
              expect(res.accepted).toBe(false);
            } else {
              expect(res.accepted).toBe(true);
            }
            next = res.state;
            break;
          }
          case "consume": {
            const res = consumeEphemeralMutation(state, op.runId);
            if (state.run.activeRunId !== op.runId) {
              expect(res.payload).toBeNull();
              expect(res.state).toEqual(state);
            } else {
              expect(res.state.pendingPayload).toBeNull();
              expect(res.state.run.hasPendingPayload).toBe(false);
            }
            next = res.state;
            break;
          }
          case "settle": {
            const res = settleEphemeralMutation(state, op.runId);
            if (state.run.activeRunId !== op.runId) {
              expect(res.shouldResetMutation).toBe(false);
              expect(res.state).toEqual(state);
            } else {
              expect(res.shouldResetMutation).toBe(true);
              expect(res.state.run.activeRunId).toBeNull();
              expect(res.state.pendingPayload).toBeNull();
            }
            next = res.state;
            break;
          }
          case "cancel": {
            const res = cancelEphemeralMutation(state);
            expect(res.state.run.activeRunId).toBeNull();
            expect(res.state.pendingPayload).toBeNull();
            next = res.state;
            break;
          }
          default: {
            const unreachable: never = op;
            return unreachable;
          }
        }
        const key = `${next.run.runSeq}:${next.run.activeRunId ?? "none"}:${next.pendingPayload ?? "none"}:${depth + 1}`;
        if (!visited.has(key)) {
          visited.add(key);
          queue.push({ state: next, depth: depth + 1 });
        }
      }
    }
    expect(visited.size).toBeGreaterThan(20);
  });

  test("[control:mc-invite-session] isolates issued invite URLs to the matching open dialog session and workspace and drops late tokens after close", () => {
    const initial = initialInviteSecretSession("team-a");
    expect(initial).toEqual({
      open: false,
      session: 0,
      workspaceSlug: "team-a",
      issuedLink: null,
    });

    const droppedWhileClosed = receiveIssuedInviteLink(initial, {
      workspaceSlug: "team-a",
      requestSession: 0,
      rawToken: "secret_closed",
      origin: "https://app.nech.dev",
    });
    expect(droppedWhileClosed).toEqual(initial);

    const opened = openInviteSecretSession(initial, "team-a");
    expect(opened).toEqual({
      open: true,
      session: 0,
      workspaceSlug: "team-a",
      issuedLink: null,
    });
    expect(openInviteSecretSession(opened, "team-a")).toEqual(opened);

    const received = receiveIssuedInviteLink(opened, {
      workspaceSlug: "team-a",
      requestSession: 0,
      rawToken: "secret/with space",
      origin: "https://app.nech.dev",
    });
    expect(received).toEqual({
      open: true,
      session: 0,
      workspaceSlug: "team-a",
      issuedLink: "https://app.nech.dev/invite/secret%2Fwith%20space",
    });

    expect(resolveVisibleInviteSession(received, "team-a")).toEqual({
      open: true,
      issuedLink: "https://app.nech.dev/invite/secret%2Fwith%20space",
    });
    expect(resolveVisibleInviteSession(received, "team-b")).toEqual({
      open: false,
      issuedLink: null,
    });

    const wrongWorkspaceDropped = receiveIssuedInviteLink(opened, {
      workspaceSlug: "team-b",
      requestSession: 0,
      rawToken: "wrong_workspace_secret",
      origin: "https://app.nech.dev",
    });
    expect(wrongWorkspaceDropped).toEqual(opened);

    const cleared = clearIssuedInviteLink(received);
    expect(cleared).toEqual({
      open: true,
      session: 0,
      workspaceSlug: "team-a",
      issuedLink: null,
    });
    expect(clearIssuedInviteLink(cleared)).toEqual(cleared);

    const blankDropped = receiveIssuedInviteLink(cleared, {
      workspaceSlug: "team-a",
      requestSession: 0,
      rawToken: "",
      origin: "https://app.nech.dev",
    });
    expect(blankDropped).toEqual(cleared);

    const closed = closeInviteSecretSession(received, "team-a");
    expect(closed).toEqual({
      open: false,
      session: 1,
      workspaceSlug: "team-a",
      issuedLink: null,
    });
    expect(closeInviteSecretSession(closed, "team-a")).toEqual(closed);

    const reopened = openInviteSecretSession(closed, "team-a");
    expect(reopened).toEqual({
      open: true,
      session: 1,
      workspaceSlug: "team-a",
      issuedLink: null,
    });

    const staleSessionDropped = receiveIssuedInviteLink(reopened, {
      workspaceSlug: "team-a",
      requestSession: 0,
      rawToken: "stale_secret_from_session_0",
      origin: "https://app.nech.dev",
    });
    expect(staleSessionDropped).toEqual(reopened);

    const currentSessionAccepted = receiveIssuedInviteLink(reopened, {
      workspaceSlug: "team-a",
      requestSession: 1,
      rawToken: "fresh_secret_session_1",
      origin: "https://app.nech.dev",
    });
    expect(currentSessionAccepted).toEqual({
      open: true,
      session: 1,
      workspaceSlug: "team-a",
      issuedLink: "https://app.nech.dev/invite/fresh_secret_session_1",
    });
  });
});
