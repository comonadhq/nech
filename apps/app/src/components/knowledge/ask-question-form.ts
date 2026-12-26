"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import { toast } from "@nech/ui";
import * as React from "react";
import { HAS_NEWER_TEXT } from "../../lib/decision-news";
import {
  buildQuestionMessage,
  describeGoneQuestion,
  findQuestionFormProblem,
  type QuestionDraft,
} from "../../lib/new-question";
import {
  describeReaders,
  findReaders,
  hasPersonBehind,
  type AskedParty,
} from "../../lib/question-readers";
import { EMPTY_TAG_LIST } from "../../lib/tag-list";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useDecisionStores, useShownItem } from "../home/decision-store";
import { useParticipantProfile } from "../people/use-profile";
import { useReadersCheck } from "../people/use-readers-check";
import { useIsOnPage } from "../use-is-on-page";
import { useNewWork, type CreateWork } from "../work/use-new-work";
import { submitKnowledgeQuestion } from "./knowledge-api";
import { nameQuestion } from "./use-question-dialog";

const createQuestion: CreateWork = async (send) => {
  const result = await submitKnowledgeQuestion(send);
  return result.ok ? { ok: true, itemId: result.data.request.id } : result;
};

const readAddress = (): string =>
  typeof window === "undefined"
    ? ""
    : `${window.location.pathname}${window.location.search}`;

interface QuestionMember extends Omit<AskedParty, "ownerParticipantId"> {
  readonly participantId: string;
  readonly handle: string;
}

function useAskedReaders(
  view: WorkspaceShellView,
  recipient: ParticipantProfileDto | undefined,
  chosen: QuestionMember | undefined,
) {
  const { profile, isLoading } = useParticipantProfile(
    view.workspace.slug,
    recipient === undefined && chosen !== undefined && hasPersonBehind(chosen)
      ? chosen.participantId
      : null,
  );
  const asked =
    recipient ??
    (chosen === undefined
      ? undefined
      : { ...chosen, ownerParticipantId: profile?.ownerParticipantId });
  return {
    isLoading,
    readers: asked === undefined ? null : findReaders(view, asked),
  };
}

interface Discarded {
  readonly text: string;
  readonly bringBack: () => boolean;
}

export function useQuestionForm({
  view,
  recipient,
  conversationId,
  members,
  firstChatId,
  onSent,
}: {
  readonly view: WorkspaceShellView;
  readonly recipient: ParticipantProfileDto | undefined;
  readonly conversationId: string | undefined;
  readonly members: readonly QuestionMember[];
  readonly firstChatId: string;
  readonly onSent: (knowledgeRequestId: string) => void;
}) {
  const isDirect = recipient !== undefined;
  const recipientId = recipient?.participantId ?? "";
  const empty = React.useMemo(
    (): QuestionDraft => ({
      conversationId: firstChatId,
      participantId: recipientId,
      question: "",
      purpose: "",
      domains: EMPTY_TAG_LIST,
      sourcesRequested: true,
      followUpAllowed: true,
      persistencePreference: "none",
    }),
    [firstChatId, recipientId],
  );
  const itemId = nameQuestion(recipient?.participantId ?? conversationId);
  const [href] = React.useState(readAddress);
  const tellNotSent = useShownItem({
    workspaceId: view.workspace.id,
    itemId,
    href,
  });
  const store = useDecisionStores().find(
    view.workspace.id,
    view.viewer.participantId,
  );
  const isOnPage = useIsOnPage();
  const [discarded, setDiscarded] = React.useState<Discarded | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const work = useNewWork<QuestionDraft>({
    memory: store.newQuestions,
    draftId: itemId,
    empty,
    workspaceSlug: view.workspace.slug,
    create: createQuestion,
    beforeSend: (isAgain) => checkReaders(isAgain),
    onSent: (id) => {
      if (isOnPage.current) onSent(id);
      else toast("Your question is sent.");
    },
    onNotSent: tellNotSent,
    onDiscarded: (bringBack) =>
      setDiscarded({ text: describeGoneQuestion(work.isUnknown), bringBack }),
  });
  const { draft } = work;
  const { readers, isLoading } = useAskedReaders(
    view,
    recipient,
    members.find(({ participantId }) => participantId === draft.participantId),
  );
  const checkReaders = useReadersCheck({
    view,
    participantId: draft.participantId,
    named: readers,
    thing: "your question",
  });

  return {
    draft,
    readersText:
      readers === null
        ? ""
        : isLoading
          ? "Nech checks who can read this."
          : describeReaders(readers, isDirect ? "direct_chat" : "shared_chat"),
    isReadingReaders: isLoading,
    isBusy: work.isBusy,
    isUnknown: work.isUnknown,
    refusal: problem ?? work.refusal,
    goneText: discarded?.text ?? null,
    change: (next: Partial<QuestionDraft>) => {
      setProblem((shown) =>
        shown === null
          ? null
          : findQuestionFormProblem({ ...draft, ...next }, isDirect),
      );
      work.change(next);
    },
    send: () => {
      const found = findQuestionFormProblem(draft, isDirect);
      setProblem(found);
      if (found === null)
        work.send(buildQuestionMessage(draft, isDirect), "Your question");
    },
    sendAgain: work.sendAgain,
    discard: () => {
      setProblem(null);
      work.discard();
    },
    bringBack: () => {
      if (discarded === null) return;
      setDiscarded(
        discarded.bringBack() ? null : { ...discarded, text: HAS_NEWER_TEXT },
      );
    },
  };
}
