"use client";

import { topicLabel } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import type * as React from "react";
import { fetchParticipantDetail } from "../agents/agents-api";
import { useOptionalQueryClient } from "../providers";
import {
  hasSavedText,
  startAiTopicsDraft,
  useAiTopicsDraft,
  type AiTopicsAnswer,
  type AiTopicsProfile,
} from "./ai-topics-draft";
import { AiTopicsForm } from "./ai-topics-form";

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
  next,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly answer: AiTopicsAnswer;
  readonly saved: AiTopicsProfile | null;
  readonly onSaved: (profile: AiTopicsProfile) => void;
  readonly next: React.ReactNode;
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
  const { draft } = useAiTopicsDraft(participantId);
  const profile = opened.data?.participant;
  const start =
    draft ??
    (profile === undefined ? null : startAiTopicsDraft(profile, answer));
  const isKnown =
    saved !== null || (profile !== undefined && hasSavedText(profile));
  return (
    <>
      <div
        aria-live="polite"
        data-testid="ai-topics-step"
        className="space-y-3"
      >
        {saved !== null ? (
          <AiTopicsSaved profile={saved} />
        ) : start !== null ? (
          <AiTopicsForm
            workspaceSlug={workspaceSlug}
            start={start}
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
      {isKnown ? next : null}
    </>
  );
}
