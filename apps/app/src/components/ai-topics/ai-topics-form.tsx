"use client";

import {
  MAX_AI_SENTENCE_CODE_POINTS,
  readTopicList,
  topicLabel,
  type AiTopics,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import { TextField } from "../chrome/workspace-controls";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { saveAiTopics } from "./ai-topics-api";

export type AiTopicsProfile = Pick<
  ParticipantProfileDto,
  | "participantId"
  | "displayName"
  | "description"
  | "knowledgeDomains"
  | "profileRevision"
>;

export interface AiTopicsFormProps {
  readonly workspaceSlug: string;
  readonly profile: AiTopicsProfile;
  readonly initial: AiTopics;
  readonly hint: string;
  readonly onSaved?: () => void;
}

export function AiTopicsForm({
  workspaceSlug,
  profile,
  initial,
  hint,
  onSaved,
}: AiTopicsFormProps): React.JSX.Element {
  const client = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [draft, setDraft] = React.useState({
    sentence: initial.sentence,
    topics: initial.topics.map(topicLabel).join(", "),
  });
  const save = useMutation(
    {
      mutationFn: saveAiTopics,
      onSuccess: () => onSaved?.(),
      onSettled: () =>
        client.invalidateQueries({
          predicate: (query) => query.queryKey[1] === workspaceScope,
        }),
    },
    client,
  );
  const sentence = draft.sentence.trim();

  return (
    <form
      method="post"
      data-testid="ai-topics-form"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (save.isPending) return;
        save.mutate({
          workspaceSlug,
          participantId: profile.participantId,
          description: sentence,
          knowledgeDomains: readTopicList(draft.topics),
          expectedRevision: profile.profileRevision,
        });
      }}
    >
      <p className="text-sm text-ink-secondary">{hint}</p>
      <TextField
        label={`What can others ask ${profile.displayName} about?`}
        multiline
        value={draft.sentence}
        disabled={save.isPending}
        onChange={(next) =>
          setDraft((current) => ({ ...current, sentence: next }))
        }
      />
      <TextField
        label="Topics, with a comma between them"
        value={draft.topics}
        disabled={save.isPending}
        onChange={(next) =>
          setDraft((current) => ({ ...current, topics: next }))
        }
      />
      {save.isError ? <Alert tone="danger">{save.error.message}</Alert> : null}
      <Button
        type="submit"
        variant="primary"
        disabled={
          save.isPending ||
          sentence === "" ||
          [...sentence].length > MAX_AI_SENTENCE_CODE_POINTS
        }
      >
        Save
      </Button>
    </form>
  );
}
