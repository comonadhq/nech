"use client";

import { readAiTopics, topicLabel } from "@nech/contracts";
import { Alert } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import type * as React from "react";
import { fetchParticipantDetail } from "../agents/agents-api";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { AiTopicsForm, type AiTopicsProfile } from "./ai-topics-form";

export function describeAnswer(aiName: string, answer: string | null): string {
  return answer === null
    ? `${aiName} did not say it. Write it here.`
    : `${aiName} wrote this. Change what is wrong or private, and press Save.`;
}

export function AiTopicsSaved({
  profile,
}: {
  readonly profile: AiTopicsProfile;
}): React.JSX.Element {
  return (
    <div
      data-testid="ai-topics-saved"
      className="space-y-1 text-sm text-ink-secondary"
    >
      <p className="font-medium text-ink">Others here can ask it about this:</p>
      <p className="wrap-anywhere">{profile.description}</p>
      {profile.knowledgeDomains.length === 0 ? null : (
        <p className="wrap-anywhere">
          Topics: {profile.knowledgeDomains.map(topicLabel).join(", ")}
        </p>
      )}
    </div>
  );
}

export function AiTopicsStep({
  workspaceSlug,
  participantId,
  answer,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly answer: string | null;
}): React.JSX.Element | null {
  const client = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const detail = useQuery(
    {
      queryKey: ["agent-detail", workspaceScope, participantId],
      queryFn: ({ signal }) =>
        fetchParticipantDetail({ workspaceSlug, participantId, signal }),
      gcTime: 0,
      retry: false,
    },
    client,
  );
  if (detail.isError) {
    return <Alert tone="danger">{detail.error.message}</Alert>;
  }
  if (detail.data === undefined) return null;
  const profile = detail.data.participant;
  return profile.description === null ? (
    <AiTopicsForm
      workspaceSlug={workspaceSlug}
      profile={profile}
      initial={readAiTopics(answer ?? "")}
      hint={describeAnswer(profile.displayName, answer)}
    />
  ) : (
    <AiTopicsSaved profile={profile} />
  );
}
