import { expect, test } from "bun:test";
import {
  evaluateGuestSessionTransition,
  guestDeadline,
  type GuestSessionTransitionState,
} from "../src/lib/guest-session-model";

const current: GuestSessionTransitionState = {
  phase: "active",
  contactId: "here",
  hardExpiresAtMs: 2000,
};
test("[control:guest-deadline] access ends at the first deadline, including an earlier credential", () => {
  const early = "2026-11-04T12:00:00Z";
  const late = "2026-11-04T15:00:00Z";
  expect(guestDeadline(late, early)).toBe(early);
  expect(guestDeadline(early, late)).toBe(early);
  expect(guestDeadline(early, null)).toBe(early);
});

test("[control:guest-check-end] a closed stream must check the bound session before it can clear a cookie", () => {
  for (const frameKind of ["revoked", "expired"] as const) {
    const result = evaluateGuestSessionTransition({
      current,
      event: {
        kind: "sse_frame",
        tabContactId: "here",
        nowMs: 1000,
        frameKind,
      },
    });
    expect(result).toEqual({
      next: current,
      recheck: frameKind,
      reloadFeed: false,
      purgeCookie: false,
    });
  }
});

test("[control:guest-end-cause] an explicit cause holds even when the local clock has passed the deadline", () => {
  for (const phase of ["pending_approval", "active"] as const)
    for (const [status, errorCode, reason] of [
      [409, "GUEST_SESSION_REPLACED", "replaced"],
      [403, "CONTACT_BLOCKED", "blocked"],
      [401, "GUEST_SESSION_EXPIRED", "expired"],
      [401, "GUEST_SESSION_MALFORMED", "missing"],
      [401, "GUEST_SESSION_MISSING", "missing"],
    ] as const)
      for (const nowMs of [1000, 2000]) {
        const result = evaluateGuestSessionTransition({
          current: { ...current, phase },
          event: {
            kind: "poll_result",
            tabContactId: "here",
            nowMs,
            status,
            errorCode,
          },
        });
        expect(result.next).toEqual({ phase: "terminal", reason });
        if (reason === "replaced") expect(result.purgeCookie).toBe(false);
      }
});
