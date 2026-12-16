import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import type { GetApprovalResponseDto } from "@nech/contracts";
import {
  approvalControls,
  statuses,
  toApprovalCard,
  type ApprovalCardState,
  type ApprovalControls,
  type ApprovalStatus,
} from "../apps/app/src/lib/approvals-model";
import {
  clockToMinutes,
  minutesToClock,
  type UtcClock,
} from "../apps/app/src/lib/governance-model";
import type { QuietMinute } from "./b21-category.test-d";

const approverId = "11111111-1111-4111-8111-111111111111";
const requesterId = "22222222-2222-4222-8222-222222222222";
const observerId = "33333333-3333-4333-8333-333333333333";
const viewers = [approverId, requesterId, observerId] as const;

function approvalDto(status: ApprovalStatus): GetApprovalResponseDto {
  return {
    approvalId: "44444444-4444-4444-8444-444444444444",
    conversationId: "55555555-5555-4555-8555-555555555555",
    status,
    action: "deploy.release",
    parameters: { version: "1.0.0" },
    parametersSha256: "a".repeat(64),
    reason: "Ship release",
    consequences: "Updates production service",
    expiresAt: "2026-12-20T12:00:00.000Z",
    createdAt: "2026-12-16T12:00:00.000Z",
    decidedAt: null,
    consumedAt: null,
    terminalAt: null,
    requesterParticipantId: requesterId,
    requiredApproverParticipantId: approverId,
    artefactVersionId: null,
    artefactSha256: null,
    requestId: null,
    handoffId: null,
  };
}

const minutes: readonly QuietMinute[] = Array.from(
  { length: 1440 },
  (_, index) => index,
);

const approvalCases: readonly {
  readonly dto: GetApprovalResponseDto;
  readonly loadedSeq: number;
  readonly viewer: string;
}[] = statuses.flatMap((status, statusIndex) =>
  viewers.map((viewer, viewerIndex) => ({
    dto: approvalDto(status),
    loadedSeq: statusIndex * viewers.length + viewerIndex + 1,
    viewer,
  })),
);

function identity<T>(value: T): T {
  return value;
}

function roundTripMinute(minute: QuietMinute): QuietMinute {
  return clockToMinutes(minutesToClock(minute));
}

function controlsForDto(
  dto: GetApprovalResponseDto,
  loadedSeq: number,
  viewer: string,
): ApprovalControls {
  return approvalControls(toApprovalCard(dto, loadedSeq), viewer);
}

function withoutEffects(run: () => void) {
  const effects: string[] = [];
  const reject = (name: string): never => {
    effects.push(name);
    throw new Error(`Unexpected effect ${name}`);
  };
  const spies = [
    spyOn(Date, "now").mockImplementation(() => reject("clock")),
    spyOn(Math, "random").mockImplementation(() => reject("random")),
    spyOn(crypto, "randomUUID").mockImplementation(() => reject("uuid")),
    spyOn(fs, "readFileSync").mockImplementation(() => reject("read")),
    spyOn(fs, "writeFileSync").mockImplementation(() => reject("write")),
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => reject("fetch"), {
        preconnect: globalThis.fetch.preconnect,
      }),
    ),
  ];
  try {
    run();
    expect(effects).toEqual([]);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

function checkIdentity(side: "left" | "right") {
  function check<A, B>(arrow: (input: A) => B, input: A): B {
    const direct = arrow(input);
    const composed =
      side === "left" ? identity(arrow(input)) : arrow(identity(input));
    expect(composed).toEqual(direct);
    return direct;
  }

  for (const minute of minutes) {
    const clock = check(minutesToClock, minute);
    expect(check(clockToMinutes, clock)).toBe(minute);
    expect(check(roundTripMinute, minute)).toBe(minute);
  }
  for (const { dto, loadedSeq, viewer } of approvalCases) {
    const toCard = (input: GetApprovalResponseDto) =>
      toApprovalCard(input, loadedSeq);
    const card = check(toCard, dto);
    const toControls = (input: ApprovalCardState) =>
      approvalControls(input, viewer);
    const expected = check(toControls, card);
    expect(
      check(
        (input: GetApprovalResponseDto) =>
          controlsForDto(input, loadedSeq, viewer),
        dto,
      ),
    ).toEqual(expected);
  }
}

test("[control:b21-category-id-left] left identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b21-category-id-right] right identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b21-category-assoc] regrouping preserves UTC minute round-trips and approval controls without effects", () => {
  withoutEffects(() => {
    for (const minute of minutes) {
      const minutesFromClock = (clock: UtcClock) =>
        clockToMinutes(identity(clock));
      const clockFromMinute = (input: QuietMinute) =>
        identity(minutesToClock(input));
      const left = minutesFromClock(minutesToClock(minute));
      const right = clockToMinutes(clockFromMinute(minute));
      expect(left).toBe(right);
      expect(left).toBe(minute);
    }
    for (const { dto, loadedSeq, viewer } of approvalCases) {
      const controlsFromCard = (card: ApprovalCardState) =>
        approvalControls(identity(card), viewer);
      const cardFromDto = (input: GetApprovalResponseDto) =>
        identity(toApprovalCard(input, loadedSeq));
      const left = controlsFromCard(toApprovalCard(dto, loadedSeq));
      const right = approvalControls(cardFromDto(dto), viewer);
      expect(left).toEqual(right);
    }
  });
});
