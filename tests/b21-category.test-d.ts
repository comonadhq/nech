import type { GetApprovalResponseDto } from "@nech/contracts";
import {
  approvalControls,
  toApprovalCard,
  type ApprovalCardState,
  type ApprovalControls,
} from "../apps/app/src/lib/approvals-model";
import {
  clockToMinutes,
  minutesToClock,
  type UtcClock,
} from "../apps/app/src/lib/governance-model";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export type QuietMinute = number;

export const b21CategoryTypedWitness = {
  minutesToClock,
  clockToMinutes,
  toApprovalCard,
  approvalControls,
} satisfies {
  minutesToClock: (minute: QuietMinute) => UtcClock;
  clockToMinutes: (clock: UtcClock) => QuietMinute;
  toApprovalCard: (
    dto: GetApprovalResponseDto,
    loadedSeq: number,
  ) => ApprovalCardState;
  approvalControls: (
    card: ApprovalCardState,
    viewerParticipantId: string,
  ) => ApprovalControls;
};

export const b21Composites = {
  minuteRoundTrip: (minute: QuietMinute): QuietMinute =>
    clockToMinutes(minutesToClock(minute)),
  controlsFromDto: (
    dto: GetApprovalResponseDto,
    loadedSeq: number,
    viewerParticipantId: string,
  ): ApprovalControls =>
    approvalControls(toApprovalCard(dto, loadedSeq), viewerParticipantId),
  clockChain: true satisfies Exact<
    ReturnType<typeof minutesToClock>,
    Parameters<typeof clockToMinutes>[0]
  >,
  approvalChain: true satisfies Exact<
    ReturnType<typeof toApprovalCard>,
    Parameters<typeof approvalControls>[0]
  >,
};
