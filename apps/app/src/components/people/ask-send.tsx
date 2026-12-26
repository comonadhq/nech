"use client";

import { useRouter } from "next/navigation";
import type { ItemMemory } from "../../lib/item-memory";
import { findLimitProblem } from "../../lib/item-actions";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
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

export const ASK_PURPOSE = "Asked in People and AI";
const MAX_QUESTION = 4_000;

export interface Recipient {
  readonly participantId: string;
  readonly displayName: string;
}

export type AskOutcome =
  | { readonly kind: "sent"; readonly knowledgeRequestId: string }
  | { readonly kind: "no_chat" }
  | { readonly kind: "unknown" }
  | { readonly kind: "refused"; readonly text: string };

const NOT_SENT =
  "Nech did not send your question. Check your connection and try again.";

function describeRefusal(status: number | null, name: string): string {
  switch (status) {
    case 402:
      return "The Workspace is read-only now, or its plan has reached a limit.";
    case 400:
    case 403:
    case 404:
      return `${name} cannot get your question now. Your text is still here.`;
    default:
      return "Nech did not send your question. Try again in a minute.";
  }
}

export async function sendQuestion({
  workspaceSlug,
  recipient: { participantId, displayName },
  question,
  key,
}: {
  readonly workspaceSlug: string;
  readonly recipient: Recipient;
  readonly question: string;
  readonly key: string;
}): Promise<AskOutcome> {
  const chat = await createDirectMessage({ workspaceSlug, participantId });
  if (!chat.ok)
    return isAmbiguousSubmissionStatus(chat.status)
      ? { kind: "no_chat" }
      : { kind: "refused", text: describeRefusal(chat.status, displayName) };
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
    : { kind: "refused", text: describeRefusal(sent.status, displayName) };
}

export function findQuestionProblem(text: string): string | null {
  return text.trim() === ""
    ? "Write your question first."
    : findLimitProblem(text, MAX_QUESTION);
}

const readAsk = (draft: ProfileDraft): AskDraft =>
  draft.kind === "ask" ? draft : EMPTY_ASK;

export function useAsk({
  workspaceSlug,
  recipient,
  drafts,
  onNews,
}: {
  readonly workspaceSlug: string;
  readonly recipient: Recipient;
  readonly drafts: ItemMemory<ProfileDraft>;
  readonly onNews: (news: PeopleNews) => void;
}) {
  const router = useRouter();
  const {
    draft,
    read,
    write: keep,
    forget,
  } = useItemDraft<ProfileDraft>(
    drafts,
    askKeyOf(recipient.participantId),
    EMPTY_ASK,
  );
  const write = (next: AskDraft) => keep(next);

  const tellSent = (knowledgeRequestId: string) =>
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

  async function send() {
    const now = readAsk(read());
    if (now.state === "sending") return;
    const problem = findQuestionProblem(now.text);
    if (problem !== null) {
      write({ ...now, refusal: problem });
      return;
    }
    const key = now.key ?? crypto.randomUUID();
    write({ ...now, key, state: "sending", refusal: null });
    const outcome = await sendQuestion({
      workspaceSlug,
      recipient,
      question: now.text.trim(),
      key,
    });
    switch (outcome.kind) {
      case "sent":
        forget();
        tellSent(outcome.knowledgeRequestId);
        return;
      case "no_chat":
        write(
          now.state === "unknown"
            ? now
            : { ...now, state: "typing", refusal: NOT_SENT },
        );
        return;
      case "unknown":
        write({ ...now, key, state: "unknown", refusal: null });
        return;
      case "refused":
        write({ ...now, key: null, state: "typing", refusal: outcome.text });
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
    tellSent,
    change: (text: string) => {
      if (readAsk(read()).state === "typing") write({ ...EMPTY_ASK, text });
    },
    discard: forget,
  };
}
