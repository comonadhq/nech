"use client";

import { Alert, CompactButton } from "@nech/ui";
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
  status: TopicsQuestion["status"],
): string {
  switch (status) {
    case "not_asked":
      return `Nobody here can see what to ask ${aiName}.`;
    case "no_answer":
      return `${aiName} did not answer. Ask it again, or write the text yourself.`;
    case "no_text":
      return `${aiName} did not say what others can ask it. Ask it again, or write the text yourself.`;
    case "no_topics":
      return `${aiName} replied, but it wrote no topics yet. Ask it again, or write the text yourself.`;
    case "waiting":
      return `Nech asked ${aiName}. The answer shows here when ${aiName} looks into Nech.`;
    case "answered":
      return `${aiName} said what others can ask it about. They see it after you read and save it.`;
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function readableAnswer(known: TopicsQuestion | undefined): string | null {
  switch (known?.status) {
    case undefined:
    case "not_asked":
      return null;
    case "answered":
      return known.answer;
    case "waiting":
    case "no_topics":
    case "no_answer":
    case "no_text":
      return known.earlierAnswer;
    default: {
      const unreachable: never = known;
      return unreachable;
    }
  }
}

function FindTopics({
  workspaceSlug,
  profile,
  onOpen,
  onButtonGone,
}: {
  readonly workspaceSlug: string;
  readonly profile: AiTopicsProfile;
  readonly onOpen: (answer: AiTopicsAnswer) => void;
  readonly onButtonGone: () => void;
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
        state.data?.status === "waiting" || state.data?.status === "no_topics"
          ? ANSWER_POLL_MS
          : false,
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
      onSuccess: async () => {
        await client.invalidateQueries({ queryKey });
        onButtonGone();
      },
    },
    client,
  );
  if (question.data === undefined && !question.isError) return null;
  const known = question.data;
  const readable = readableAnswer(known);
  return (
    <div className="space-y-2">
      {known === undefined ? (
        <Alert tone="danger">{question.error?.message}</Alert>
      ) : (
        <p
          aria-live="polite"
          data-testid={`ai-topics-${known.status}`}
          className="text-ink-secondary wrap-anywhere"
        >
          {describeQuestion(displayName, known.status)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {known === undefined ? (
          <CompactButton
            type="button"
            size="form"
            variant="secondary"
            onClick={() => void question.refetch().then(onButtonGone)}
          >
            Try again
          </CompactButton>
        ) : null}
        {readable !== null ? (
          <CompactButton
            type="button"
            size="form"
            variant={known?.status === "answered" ? "primary" : "secondary"}
            onClick={() => onOpen({ kind: "text", text: readable })}
          >
            {known?.status === "answered"
              ? "Read the answer"
              : "Read the earlier answer"}
          </CompactButton>
        ) : null}
        {known === undefined || known.status === "waiting" ? null : (
          <CompactButton
            type="button"
            size="form"
            variant={known.status === "answered" ? "ghost" : "secondary"}
            disabled={ask.isPending}
            onClick={() =>
              ask.mutate(`ai-topics:${participantId}:${crypto.randomUUID()}`)
            }
          >
            {known.status === "answered"
              ? "Ask again"
              : "Ask what it can help with"}
          </CompactButton>
        )}
        {known?.status === "answered" ? null : (
          <CompactButton
            type="button"
            size="form"
            variant="ghost"
            onClick={() => onOpen({ kind: "not_asked" })}
          >
            Write it myself
          </CompactButton>
        )}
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
  const isOpen = start !== null;
  const groupRef = React.useRef<HTMLDivElement | null>(null);
  const wasOpenRef = React.useRef(isOpen);
  React.useEffect(() => {
    if (wasOpenRef.current && !isOpen) groupRef.current?.focus();
    wasOpenRef.current = isOpen;
  }, [isOpen]);
  const open = (answer: AiTopicsAnswer): void =>
    setOpened(startAiTopicsDraft(profile, answer));
  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={`What others can ask ${profile.displayName}`}
      tabIndex={-1}
      className="space-y-2 focus:outline-none"
    >
      {start !== null ? (
        <>
          <AiTopicsForm
            workspaceSlug={workspaceSlug}
            start={start}
            takeFocus
            onSaved={() => setOpened(null)}
          />
          <CompactButton
            type="button"
            size="form"
            variant="ghost"
            onClick={() => {
              forget();
              setOpened(null);
            }}
          >
            Close without saving
          </CompactButton>
        </>
      ) : hasSavedText(profile) ? (
        <CompactButton
          type="button"
          size="form"
          variant="secondary"
          onClick={() => open({ kind: "not_asked" })}
        >
          Change what others can ask
        </CompactButton>
      ) : (
        <FindTopics
          workspaceSlug={workspaceSlug}
          profile={profile}
          onOpen={open}
          onButtonGone={() => {
            if (document.activeElement === document.body) {
              groupRef.current?.focus();
            }
          }}
        />
      )}
    </div>
  );
}
