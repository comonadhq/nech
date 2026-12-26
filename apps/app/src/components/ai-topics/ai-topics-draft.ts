"use client";

import {
  readAiTopics,
  topicLabel,
  type ParticipantProfileDto,
} from "@nech/contracts";
import * as React from "react";
import type { ItemMemory } from "../../lib/item-memory";
import { useItemDraft } from "../use-item-draft";

export type AiTopicsProfile = Pick<
  ParticipantProfileDto,
  | "participantId"
  | "displayName"
  | "description"
  | "knowledgeDomains"
  | "profileRevision"
>;

export type AiTopicsAnswer =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "none" }
  | { readonly kind: "not_asked" };

interface TypedTopics {
  readonly sentence: string;
  readonly topics: string;
}

export interface AiTopicsDraft extends TypedTopics {
  readonly opened: TypedTopics;
  readonly seen: AiTopicsProfile;
  readonly newer: AiTopicsProfile | null;
  readonly hint: string;
}

export type AiTopicsDrafts = ItemMemory<AiTopicsDraft | null>;

const AiTopicsDraftsContext = React.createContext<AiTopicsDrafts | undefined>(
  undefined,
);

export const AiTopicsDraftsProvider = AiTopicsDraftsContext.Provider;

export function useAiTopicsDraft(participantId: string) {
  return useItemDraft(
    React.useContext(AiTopicsDraftsContext),
    participantId,
    null,
  );
}

export function useHasTypedAiTopics(): () => boolean {
  const drafts = React.useContext(AiTopicsDraftsContext);
  return () => drafts !== undefined && hasTypedAiTopics(drafts);
}

export function useForgetAiTopicsDrafts(): () => void {
  const drafts = React.useContext(AiTopicsDraftsContext);
  return React.useCallback(() => {
    for (const [participantId] of drafts?.entries() ?? []) {
      drafts?.forget(participantId);
    }
  }, [drafts]);
}

export function hasSavedText({
  description,
  knowledgeDomains,
}: AiTopicsProfile): boolean {
  return description !== null || knowledgeDomains.length > 0;
}

function describeStart(
  { displayName, description, knowledgeDomains }: AiTopicsProfile,
  answer: AiTopicsAnswer,
): string {
  if (description !== null) {
    return "Others here see this now. Change what is wrong or private, and press Save.";
  }
  if (knowledgeDomains.length > 0) {
    return answer.kind === "text"
      ? `Others here see these topics now. ${displayName} wrote the sentence. Change what is wrong or private, and press Save.`
      : "Others here see these topics now. Write one sentence too, and press Save.";
  }
  switch (answer.kind) {
    case "text":
      return `${displayName} wrote this. Change what is wrong or private, and press Save.`;
    case "none":
      return `${displayName} did not say it. Write it here.`;
    case "not_asked":
      return "Write one sentence and some topics, and press Save.";
    default: {
      const unreachable: never = answer;
      return unreachable;
    }
  }
}

export function startAiTopicsDraft(
  profile: AiTopicsProfile,
  answer: AiTopicsAnswer,
): AiTopicsDraft {
  const proposed = readAiTopics(answer.kind === "text" ? answer.text : "");
  const opened = {
    sentence: profile.description ?? proposed.sentence,
    topics: (hasSavedText(profile)
      ? profile.knowledgeDomains.map(topicLabel)
      : proposed.topics
    ).join(", "),
  };
  return {
    ...opened,
    opened,
    seen: profile,
    newer: null,
    hint: describeStart(profile, answer),
  };
}

export function isTyped({ opened, ...typed }: AiTopicsDraft): boolean {
  return (
    typed.newer !== null ||
    typed.sentence !== opened.sentence ||
    typed.topics !== opened.topics
  );
}

export const hasTypedAiTopics = (drafts: AiTopicsDrafts): boolean =>
  drafts.entries().some(([, draft]) => draft !== null && isTyped(draft));

export function endTopic(topics: string): string {
  const typed = topics.trimEnd();
  return typed === "" || /[,，]$/.test(typed) ? topics : `${typed}, `;
}
