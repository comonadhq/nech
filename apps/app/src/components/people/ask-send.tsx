"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import { useRouter } from "next/navigation";
import * as React from "react";
import { HAS_NEWER_TEXT } from "../../lib/decision-news";
import type { ItemMemory } from "../../lib/item-memory";
import { describeGoneQuestion } from "../../lib/new-question";
import { findLimitProblem } from "../../lib/item-actions";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { canBeStoredAlready } from "../../lib/new-work-state";
import { buildPeopleHref } from "../../lib/people-address";
import {
  describeNotSent,
  type QuestionReaders,
} from "../../lib/question-readers";
import { readApiErrorDto } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useShownItem } from "../home/decision-store";
import {
  createDirectMessage,
  submitKnowledgeQuestion,
} from "../knowledge/knowledge-api";
import { useItemDraft } from "../use-item-draft";
import type { PeopleNews } from "./pane-props";
import {
  askKeyOf,
  EMPTY_ASK,
  type AskDraft,
  type ProfileDraft,
} from "./profile-draft";
import { useReadersCheck } from "./use-readers-check";

export const ASK_PURPOSE = "Asked in People and AI";
const MAX_QUESTION = 4_000;

type Recipient = Pick<ParticipantProfileDto, "participantId" | "displayName">;

export type AskOutcome =
  | { readonly kind: "sent"; readonly knowledgeRequestId: string }
  | { readonly kind: "no_chat" }
  | { readonly kind: "unknown" }
  | {
      readonly kind: "refused";
      readonly text: string;
      readonly canBeStored: boolean;
    };

const THING = "your question";

function describeRefusal(
  status: number | null,
  name: string,
  isAgain: boolean,
): string {
  switch (status) {
    case 402:
      return `The Workspace is read-only now, or its plan has reached a limit.${isAgain ? " Nech did not send it again." : ""}`;
    case 400:
    case 403:
    case 404:
      return `${name} cannot get your question now. ${isAgain ? "Nech did not send it again." : "Your text is still here."}`;
    default:
      return `Nech did not send ${isAgain ? "it again" : THING}. Try again in a minute.`;
  }
}

export async function sendQuestion({
  workspaceSlug,
  recipient: { participantId, displayName },
  question,
  key,
  isAgain = false,
}: {
  readonly workspaceSlug: string;
  readonly recipient: Recipient;
  readonly question: string;
  readonly key: string;
  readonly isAgain?: boolean;
}): Promise<AskOutcome> {
  const refuse = (status: number | null, code: string | null): AskOutcome => {
    const canBeStored = canBeStoredAlready(isAgain, code);
    return {
      kind: "refused",
      text: describeRefusal(status, displayName, canBeStored),
      canBeStored,
    };
  };
  const chat = await createDirectMessage({ workspaceSlug, participantId });
  if (!chat.ok)
    return isAmbiguousSubmissionStatus(chat.status)
      ? { kind: "no_chat" }
      : refuse(chat.status, null);
  const sent = await submitKnowledgeQuestion({
    workspaceSlug,
    payload: {
      conversationId: chat.data,
      recipientParticipantId: participantId,
      question,
      purpose: ASK_PURPOSE,
      domains: [],
      sourcesRequested: true,
      followUpAllowed: true,
      persistencePreference: "none",
    },
    idempotencyKey: key,
  });
  if (sent.ok)
    return { kind: "sent", knowledgeRequestId: sent.data.request.id };
  return isAmbiguousSubmissionStatus(sent.status)
    ? { kind: "unknown" }
    : refuse(sent.status, readApiErrorDto(sent.raw)?.code ?? null);
}

export function findQuestionProblem(text: string): string | null {
  return text.trim() === ""
    ? "Write your question first."
    : findLimitProblem(text, MAX_QUESTION);
}

const readAsk = (draft: ProfileDraft): AskDraft =>
  draft.kind === "ask" ? draft : EMPTY_ASK;

export function useTellSent(
  workspaceSlug: string,
  onNews: (news: PeopleNews) => void,
): (knowledgeRequestId: string) => void {
  const router = useRouter();
  return (knowledgeRequestId) =>
    onNews({
      text: "Your question is sent.",
      action: {
        label: "Open",
        onPress: () =>
          router.push(
            `/w/${workspaceSlug}/knowledge?knowledgeRequestId=${knowledgeRequestId}`,
          ),
      },
    });
}

export function useAsk({
  view,
  recipient,
  readers,
  isBlocked,
  drafts,
  onNews,
}: {
  readonly view: WorkspaceShellView;
  readonly recipient: Recipient;
  readonly readers: QuestionReaders;
  readonly isBlocked: boolean;
  readonly drafts: ItemMemory<ProfileDraft>;
  readonly onNews: (news: PeopleNews) => void;
}) {
  const workspaceSlug = view.workspace.slug;
  const { participantId, displayName } = recipient;
  const itemId = askKeyOf(participantId);
  const {
    draft,
    read,
    write: keep,
    forget,
  } = useItemDraft<ProfileDraft>(drafts, itemId, EMPTY_ASK);
  const write = (next: AskDraft) => keep(next);
  React.useEffect(
    () => () => {
      if (readAsk(read()).text === "") forget();
    },
    [read, forget],
  );
  const checkReaders = useReadersCheck({
    view,
    participantId,
    named: readers,
    thing: THING,
  });
  const tellSent = useTellSent(workspaceSlug, onNews);
  const tellNotSent = useShownItem({
    workspaceId: view.workspace.id,
    itemId,
    href: buildPeopleHref(workspaceSlug, {
      open: { kind: "participant", participantId },
    }),
  });
  function keepNotSent(next: AskDraft) {
    write(next);
    tellNotSent({
      itemName: `Your question to ${displayName}`,
      refusal: next.refusal,
    });
  }

  function bringBack(gone: AskDraft) {
    if (readAsk(read()).text.trim() === "") {
      write(gone);
      onNews({ text: "Your question is back." });
    } else
      onNews({
        text: HAS_NEWER_TEXT,
        action: { label: "Bring back", onPress: () => bringBack(gone) },
      });
  }

  async function send() {
    const now = readAsk(read());
    if (now.state === "sending" || isBlocked) return;
    const problem = findQuestionProblem(now.text);
    if (problem !== null) {
      write({ ...now, refusal: problem });
      return;
    }
    const key = now.key ?? crypto.randomUUID();
    const isAgain = now.state === "unknown";
    write({ ...now, key, state: "sending", refusal: null });
    const newReaders = await checkReaders(isAgain);
    if (newReaders !== null) {
      keepNotSent({ ...now, refusal: newReaders });
      return;
    }
    const outcome = await sendQuestion({
      workspaceSlug,
      recipient,
      question: now.text.trim(),
      key,
      isAgain,
    });
    switch (outcome.kind) {
      case "sent":
        forget();
        tellSent(outcome.knowledgeRequestId);
        return;
      case "no_chat":
        keepNotSent({ ...now, refusal: describeNotSent(THING, isAgain) });
        return;
      case "unknown":
        keepNotSent({ ...now, key, state: "unknown", refusal: null });
        return;
      case "refused":
        keepNotSent({
          ...now,
          ...(outcome.canBeStored ? {} : { state: "typing", key: null }),
          refusal: outcome.text,
        });
        return;
      default: {
        const unhandled: never = outcome;
        return unhandled;
      }
    }
  }

  return {
    ask: readAsk(draft),
    send,
    change: (text: string) => {
      if (readAsk(read()).state !== "typing") return;
      if (text === "" && !isBlocked) forget();
      else write({ ...EMPTY_ASK, text });
    },
    discard: () => {
      const gone = readAsk(read());
      forget();
      onNews({
        text: describeGoneQuestion(gone.state === "unknown"),
        action: { label: "Bring back", onPress: () => bringBack(gone) },
      });
    },
  };
}
