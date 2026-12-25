"use client";

import { readAiTopics, topicLabel } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import type * as React from "react";
import { fetchParticipantDetail } from "../agents/agents-api";
import { useOptionalQueryClient } from "../providers";
import {
  AiTopicsForm,
  savedTopics,
  type AiTopicsProfile,
} from "./ai-topics-form";

export type AiTopicsAnswer =
  { readonly kind: "text"; readonly text: string } | { readonly kind: "none" };

export function describeAnswer(aiName: string, answer: AiTopicsAnswer): string {
  return answer.kind === "none"
    ? `${aiName} did not say it. Write it here.`
    : `${aiName} wrote this. Change what is wrong or private, and press Save.`;
}

function AiTopicsSaved({
  profile,
}: {
  readonly profile: AiTopicsProfile;
}): React.JSX.Element {
  return (
    <div className="space-y-1 text-sm text-ink-secondary">
      <p className="font-medium text-ink">
        {profile.description === null
          ? "Saved. Others here see no text."
          : "Saved. Others here see this:"}
      </p>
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
  saved,
  onSaved,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly answer: AiTopicsAnswer;
  readonly saved: AiTopicsProfile | null;
  readonly onSaved: (profile: AiTopicsProfile) => void;
}): React.JSX.Element {
  const client = useOptionalQueryClient();
  const opened = useQuery(
    {
      queryKey: ["ai-topics-opened", participantId],
      queryFn: ({ signal }) =>
        fetchParticipantDetail({ workspaceSlug, participantId, signal }),
      gcTime: 0,
      staleTime: "static",
      retry: false,
    },
    client,
  );
  const profile = opened.data?.participant;
  return (
    <div aria-live="polite" data-testid="ai-topics-step" className="space-y-3">
      {saved !== null ? (
        <AiTopicsSaved profile={saved} />
      ) : profile !== undefined ? (
        <AiTopicsForm
          workspaceSlug={workspaceSlug}
          profile={profile}
          initial={
            profile.description !== null
              ? savedTopics(profile)
              : readAiTopics(answer.kind === "text" ? answer.text : "")
          }
          hint={
            profile.description !== null
              ? "Others here see this now. Change what is wrong or private, and press Save."
              : describeAnswer(profile.displayName, answer)
          }
          takeFocus
          onSaved={onSaved}
        />
      ) : opened.isError ? (
        <Alert tone="danger">
          {opened.error.message}{" "}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void opened.refetch()}
          >
            Try again
          </Button>
        </Alert>
      ) : null}
    </div>
  );
}
