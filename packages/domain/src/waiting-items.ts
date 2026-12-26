import type { MessageId, ParticipantId } from "@nech/auth";
import {
  isWaitingFor,
  resolveWaitingSide,
  type WaitingFacts,
  type WaitingKind,
  type WaitingSide,
  type WaitingStatus,
} from "@nech/contracts";
import type {
  AgentReportAi,
  AgentReportConversation,
  ReportViewer,
} from "./agent-reports";

export const WAITING_KINDS = [
  "approval",
  "request",
  "handoff",
  "knowledge_request",
] as const satisfies readonly WaitingKind[];
export const WAITING_SIDES = [
  "asker",
  "asked",
] as const satisfies readonly WaitingSide[];
export const WAITING_PARTY_KINDS = [
  "human",
  "agent",
  "service",
  "external_contact",
] as const;

export interface WaitingParty {
  readonly participantId: ParticipantId;
  readonly displayName: string;
  readonly kind: (typeof WAITING_PARTY_KINDS)[number];
  readonly primaryProvider: string | null;
  readonly ownerParticipantId: ParticipantId | null;
  readonly ownerDisplayName: string | null;
}

export interface WaitingItemFacts {
  readonly itemId: string;
  readonly kind: WaitingKind;
  readonly status: WaitingStatus;
  readonly turn: WaitingSide | null;
  readonly title: string;
  readonly about: string | null;
  readonly conversation: AgentReportConversation;
  readonly originMessageId: MessageId | null;
  readonly asker: WaitingParty;
  readonly asked: WaitingParty;
  readonly waitsSince: Date;
  readonly closesAt: Date | null;
  readonly goneSide: WaitingSide | null;
  readonly isClaimed: boolean;
  readonly question: string | null;
  readonly answer: string | null;
  readonly isAnswerCut: boolean;
}

export interface WaitingItemsSnapshot {
  readonly facts: readonly WaitingItemFacts[];
  readonly hasMoreItems: boolean;
  readonly isReadOnly: boolean;
}

export interface WaitingItem {
  readonly itemId: string;
  readonly kind: WaitingKind;
  readonly status: WaitingStatus;
  readonly side: WaitingSide;
  readonly title: string;
  readonly about: string | null;
  readonly from: WaitingParty;
  readonly conversation: AgentReportConversation;
  readonly originMessageId: MessageId | null;
  readonly newestAt: Date;
  readonly closesAt: Date | null;
  readonly isPeerGone: boolean;
  readonly question: string | null;
  readonly answer: string | null;
  readonly isAnswerCut: boolean;
}

export const HELD_TEXT_FORMS = ["answer", "message"] as const;

export interface HeldText {
  readonly heldTextId: string;
  readonly form: (typeof HELD_TEXT_FORMS)[number];
  readonly ai: AgentReportAi;
  readonly asker: WaitingParty;
  readonly conversation: AgentReportConversation;
  readonly title: string | null;
  readonly originMessageId: MessageId | null;
  readonly newestAt: Date;
  readonly closesAt: Date;
}

export interface HeldTextsSnapshot {
  readonly texts: readonly HeldText[];
  readonly hasMoreTexts: boolean;
}

export function selectWaitingItems(
  items: readonly WaitingItemFacts[],
  viewer: ReportViewer,
): readonly WaitingItem[] {
  return items.flatMap((item) => {
    const facts: WaitingFacts = {
      kind: item.kind,
      status: item.status,
      turn: item.turn,
      askerParticipantId: item.asker.participantId,
      askedParticipantId: item.asked.participantId,
      closesAtMs: item.closesAt?.getTime() ?? null,
      isArchived: item.conversation.archived,
      goneSide: item.goneSide,
      isClaimed: item.isClaimed,
      isDirectChat: item.conversation.kind === "dm",
    };
    const side = resolveWaitingSide(facts);
    const isForViewer = isWaitingFor(facts, {
      participantId: viewer.participantId,
      observedAtMs: viewer.observedAt.getTime(),
    });
    if (side === null || !isForViewer) return [];
    return [
      {
        itemId: item.itemId,
        kind: item.kind,
        status: item.status,
        side,
        title: item.title,
        about: item.about,
        from: side === "asked" ? item.asker : item.asked,
        conversation: item.conversation,
        originMessageId: item.originMessageId,
        newestAt: item.waitsSince,
        closesAt: item.closesAt,
        isPeerGone: item.goneSide !== null,
        question: item.question,
        answer: item.answer,
        isAnswerCut: item.isAnswerCut,
      },
    ];
  });
}
