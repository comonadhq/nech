"use client";

import { readAiTopics } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { askForTopics, fetchTopicsQuestion } from "./ai-topics-api";
import { AiTopicsForm, type AiTopicsProfile } from "./ai-topics-form";
import { describeAnswer } from "./ai-topics-step";

const ANSWER_POLL_MS = 5_000;

export interface AiTopicsPanelProps {
  readonly workspaceSlug: string;
  readonly profile: AiTopicsProfile;
}

function ChangeTopics({
  workspaceSlug,
  profile,
}: AiTopicsPanelProps): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  return open ? (
    <AiTopicsForm
      workspaceSlug={workspaceSlug}
      profile={profile}
      initial={{
        sentence: profile.description ?? "",
        topics: profile.knowledgeDomains,
      }}
      hint="The people and AI here read this before they ask."
      onSaved={() => setOpen(false)}
    />
  ) : (
    <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
      Change what others can ask
    </Button>
  );
}

function FindTopics({
  workspaceSlug,
  profile,
}: AiTopicsPanelProps): React.JSX.Element | null {
  const client = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { participantId, displayName } = profile;
  const queryKey = ["ai-topics", workspaceScope, participantId];
  const question = useQuery(
    {
      queryKey,
      queryFn: ({ signal }) =>
        fetchTopicsQuestion({ workspaceSlug, participantId, signal }),
      retry: false,
      refetchInterval: ({ state }) =>
        state.data?.status === "waiting" ? ANSWER_POLL_MS : false,
    },
    client,
  );
  const ask = useMutation(
    {
      mutationFn: async (idempotencyKey: string) => {
        const asked = await askForTopics({
          workspaceSlug,
          participantId,
          idempotencyKey,
        });
        if (!asked.ok) throw new Error(asked.message);
      },
      onSuccess: () => client.invalidateQueries({ queryKey }),
    },
    client,
  );
  if (question.isError) {
    return <Alert tone="danger">{question.error.message}</Alert>;
  }
  if (question.data === undefined) return null;
  switch (question.data.status) {
    case "answered":
      return (
        <AiTopicsForm
          workspaceSlug={workspaceSlug}
          profile={profile}
          initial={readAiTopics(question.data.answer ?? "")}
          hint={describeAnswer(displayName, question.data.answer)}
        />
      );
    case "waiting":
      return (
        <p className="text-sm text-ink-secondary" data-testid="ai-topics-wait">
          Nech asked {displayName}. The answer shows here when {displayName}{" "}
          looks into Nech.
        </p>
      );
    case "not_asked":
      return (
        <div className="space-y-2">
          <p className="text-sm text-ink-secondary">
            Nobody here can see what to ask {displayName}.
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={ask.isPending}
            onClick={() =>
              ask.mutate(`ai-topics:${participantId}:${crypto.randomUUID()}`)
            }
          >
            Ask what it can help with
          </Button>
          {ask.isError ? (
            <Alert tone="danger">{ask.error.message}</Alert>
          ) : null}
        </div>
      );
    default: {
      const unreachable: never = question.data;
      return unreachable;
    }
  }
}

export function AiTopicsPanel(
  props: AiTopicsPanelProps,
): React.JSX.Element | null {
  return props.profile.description === null ? (
    <FindTopics {...props} />
  ) : (
    <ChangeTopics {...props} />
  );
}
