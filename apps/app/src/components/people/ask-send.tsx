"use client";

import type { ParticipantProfileDto } from "@nech/contracts";
import { useRouter } from "next/navigation";
import { HAS_NEWER_TEXT } from "../../lib/decision-news";
import type { ItemMemory } from "../../lib/item-memory";
import { describeGoneQuestion } from "../../lib/new-question";
import { findLimitProblem } from "../../lib/item-actions";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { buildPeopleHref } from "../../lib/people-address";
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
import { findPersonName, type PaneKind } from "./profile-head";
import { readNewestProfile, useKeepProfile } from "./use-profile";

export const ASK_PURPOSE = "Asked in People and AI";
const MAX_QUESTION = 4_000;

type Recipient = Pick<ParticipantProfileDto, "participantId" | "displayName">;

export type AskOutcome =
  | { readonly kind: "sent"; readonly knowledgeRequestId: string }
  | { readonly kind: "no_chat" }
  | { readonly kind: "new_person"; readonly newest: ParticipantProfileDto }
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

const describeNewPerson = (
  name: string,
  personName: string | undefined,
  isAgain: boolean,
) =>
  [
    personName === undefined
      ? `${name} is not your AI any more.`
      : `${name} belongs to ${personName} now, who can read this too.`,
    isAgain ? "Nech did not send it again." : "Nech did not send it.",
  ].join(" ");

export async function sendQuestion({
  workspaceSlug,
  recipient: { participantId, displayName },
  question,
  key,
  onlyPersonId = null,
}: {
  readonly workspaceSlug: string;
  readonly recipient: Recipient;
  readonly question: string;
  readonly key: string;
  readonly onlyPersonId?: string | null;
}): Promise<AskOutcome> {
  if (onlyPersonId !== null) {
    const newest = await readNewestProfile({ workspaceSlug, participantId });
    if (newest === null) return { kind: "no_chat" };
    if (newest.ownerParticipantId !== onlyPersonId)
      return { kind: "new_person", newest };
  }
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
  view,
  recipient,
  kind,
  drafts,
  onNews,
}: {
  readonly view: WorkspaceShellView;
  readonly recipient: Recipient;
  readonly kind: PaneKind;
  readonly drafts: ItemMemory<ProfileDraft>;
  readonly onNews: (news: PeopleNews) => void;
}) {
  const router = useRouter();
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
  const keepProfile = useKeepProfile(workspaceSlug, participantId);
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
      onlyPersonId: kind === "own_ai" ? view.viewer.participantId : null,
    });
    switch (outcome.kind) {
      case "sent":
        forget();
        tellSent(outcome.knowledgeRequestId);
        return;
      case "no_chat":
        keepNotSent({
          ...now,
          refusal: now.state === "unknown" ? null : NOT_SENT,
        });
        return;
      case "new_person":
        keepProfile(outcome.newest);
        keepNotSent({
          ...now,
          refusal: describeNewPerson(
            displayName,
            findPersonName(view, outcome.newest),
            now.state === "unknown",
          ),
        });
        return;
      case "unknown":
        keepNotSent({ ...now, key, state: "unknown", refusal: null });
        return;
      case "refused":
        keepNotSent({
          ...now,
          key: null,
          state: "typing",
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
    tellSent,
    change: (text: string) => {
      if (readAsk(read()).state === "typing") write({ ...EMPTY_ASK, text });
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
