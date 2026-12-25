"use client";

import { Alert, Button } from "@nech/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import {
  askForTopics,
  fetchTopicsQuestion,
  type TopicsQuestion,
} from "./ai-topics-api";
import {
  hasSavedText,
  startAiTopicsDraft,
  useAiTopicsDraft,
  type AiTopicsAnswer,
  type AiTopicsDraft,
  type AiTopicsProfile,
} from "./ai-topics-draft";
import { AiTopicsForm } from "./ai-topics-form";

const ANSWER_POLL_MS = 5_000;

function describeQuestion(
  aiName: string,
  status: Exclude<TopicsQuestion["status"], "answered">,
): string {
  switch (status) {
    case "not_asked":
      return `Nobody here can see what to ask ${aiName}.`;
    case "no_answer":
      return `${aiName} did not answer. Ask it again, or write the text yourself.`;
    case "waiting":
      return `Nech asked ${aiName}. The answer shows here when ${aiName} looks into Nech.`;
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function FindTopics({
  workspaceSlug,
  profile,
  onOpen,
}: {
  readonly workspaceSlug: string;
  readonly profile: AiTopicsProfile;
  readonly onOpen: (answer: AiTopicsAnswer) => void;
}): React.JSX.Element | null {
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
  if (question.data === undefined) {
    return question.isError ? (
      <Alert tone="danger">{question.error.message}</Alert>
    ) : null;
  }
  if (question.data.status === "answered") {
    const { answer } = question.data;
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-secondary">
          {displayName} said what others can ask it about. They see it after you
          read and save it.
        </p>
        <Button
          type="button"
          variant="primary"
          onClick={() =>
            onOpen(
              answer === null
                ? { kind: "none" }
                : { kind: "text", text: answer },
            )
          }
        >
          Read the answer
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p
        aria-live="polite"
        data-testid={`ai-topics-${question.data.status}`}
        className="text-sm text-ink-secondary"
      >
        {describeQuestion(displayName, question.data.status)}
      </p>
      <div className="flex flex-wrap gap-2">
        {question.data.status === "waiting" ? null : (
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
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={() => onOpen({ kind: "not_asked" })}
        >
          Write it myself
        </Button>
      </div>
      {ask.isError ? <Alert tone="danger">{ask.error.message}</Alert> : null}
    </div>
  );
}

export function AiTopicsPanel({
  workspaceSlug,
  profile,
}: {
  readonly workspaceSlug: string;
  readonly profile: AiTopicsProfile;
}): React.JSX.Element {
  const { draft, forget } = useAiTopicsDraft(profile.participantId);
  const [opened, setOpened] = React.useState<AiTopicsDraft | null>(null);
  const start = draft ?? opened;
  const open = (answer: AiTopicsAnswer): void =>
    setOpened(startAiTopicsDraft(profile, answer));
  if (start !== null) {
    return (
      <div className="space-y-2">
        <AiTopicsForm
          workspaceSlug={workspaceSlug}
          start={start}
          onSaved={() => setOpened(null)}
        />
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            forget();
            setOpened(null);
          }}
        >
          Close without saving
        </Button>
      </div>
    );
  }
  return hasSavedText(profile) ? (
    <Button
      type="button"
      variant="secondary"
      onClick={() => open({ kind: "not_asked" })}
    >
      Change what others can ask
    </Button>
  ) : (
    <FindTopics workspaceSlug={workspaceSlug} profile={profile} onOpen={open} />
  );
}
