"use client";

import {
  MAX_AI_SENTENCE_CODE_POINTS,
  readTopicList,
  removeHiddenCharacters,
  topicLabel,
} from "@nech/contracts";
import { Alert, Button, Input, Label } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import { TextField } from "../chrome/workspace-controls";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { saveAiTopics } from "./ai-topics-api";
import {
  endTopic,
  hasSavedText,
  useAiTopicsDraft,
  type AiTopicsDraft,
  type AiTopicsProfile,
} from "./ai-topics-draft";

export interface AiTopicsFormProps {
  readonly workspaceSlug: string;
  readonly start: AiTopicsDraft;
  readonly takeFocus?: boolean;
  readonly onSaved: (profile: AiTopicsProfile) => void;
}

function describeProblem(sentence: string, topicCount: number): string | null {
  const tooMany = [...sentence].length - MAX_AI_SENTENCE_CODE_POINTS;
  if (tooMany > 0) {
    return `The text is ${tooMany} ${tooMany === 1 ? "character" : "characters"} too long.`;
  }
  return sentence === "" && topicCount > 0
    ? "Write one sentence too, because others read it first."
    : null;
}

export function AiTopicsForm({
  workspaceSlug,
  start,
  takeFocus = false,
  onSaved,
}: AiTopicsFormProps): React.JSX.Element {
  const client = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const topicsId = React.useId();
  const hintRef = React.useRef<HTMLParagraphElement | null>(null);
  const [opened] = React.useState(start);
  const kept = useAiTopicsDraft(opened.seen.participantId);
  const draft = kept.draft ?? opened;
  React.useEffect(() => {
    if (takeFocus && document.activeElement === document.body) {
      hintRef.current?.focus();
    }
  }, [takeFocus]);
  const save = useMutation(
    {
      mutationFn: saveAiTopics,
      onSuccess: ({ kind, profile }) => {
        if (kind === "changed") {
          kept.write({ ...draft, seen: profile, newer: profile });
          return;
        }
        kept.forget();
        onSaved(profile);
        void client.invalidateQueries({
          predicate: (query) => query.queryKey[1] === workspaceScope,
        });
      },
    },
    client,
  );
  const { seen, newer } = draft;
  const sentence = removeHiddenCharacters(draft.sentence).trim();
  const { topics, dropped } = readTopicList(draft.topics);
  const problem = describeProblem(sentence, topics.length);
  const isEmpty = sentence === "" && topics.length === 0;

  const change = (typed: Partial<AiTopicsDraft>): void =>
    kept.write({ ...draft, ...typed });

  return (
    <form
      method="post"
      data-testid="ai-topics-form"
      className="space-y-3"
      onSubmit={(event) => event.preventDefault()}
    >
      <p
        ref={hintRef}
        tabIndex={-1}
        className="text-sm text-ink-secondary wrap-anywhere focus:outline-none"
      >
        {draft.hint} The people and AI here can read it, also guests in a shared
        channel.
      </p>
      <TextField
        label={`What can others ask ${seen.displayName} about?`}
        multiline
        value={draft.sentence}
        disabled={save.isPending}
        onChange={(sentenceText) => change({ sentence: sentenceText })}
      />
      <div className="space-y-1">
        <Label htmlFor={topicsId}>Topics, with a comma between them</Label>
        <Input
          id={topicsId}
          value={draft.topics}
          disabled={save.isPending}
          onChange={(event) => change({ topics: event.currentTarget.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            change({ topics: endTopic(draft.topics) });
          }}
        />
      </div>
      <div aria-live="polite" className="space-y-2 text-sm wrap-anywhere">
        {dropped.length > 0 ? (
          <p data-testid="ai-topics-dropped" className="text-warning">
            Nech cannot save these topics: {dropped.join(", ")}. A topic has
            only the letters a to z and digits. Keep the word in the text above.
          </p>
        ) : null}
        {problem === null ? null : <p className="text-danger">{problem}</p>}
        {newer === null ? null : (
          <p data-testid="ai-topics-newer" className="text-warning">
            Somebody saved a different text a moment ago:{" "}
            {newer.description === null ? "no text" : `“${newer.description}”`}
            {newer.knowledgeDomains.length === 0
              ? "."
              : `, with the topics ${newer.knowledgeDomains.map(topicLabel).join(", ")}.`}{" "}
            Press Save to put your text in its place.
          </p>
        )}
        {isEmpty && hasSavedText(seen) ? (
          <p className="text-ink-secondary">
            With no text, others cannot see what to ask {seen.displayName}.
          </p>
        ) : null}
      </div>
      {save.isError ? <Alert tone="danger">{save.error.message}</Alert> : null}
      <Button
        type="button"
        variant="primary"
        disabled={
          save.isPending || problem !== null || (isEmpty && !hasSavedText(seen))
        }
        onClick={() =>
          save.mutate({
            workspaceSlug,
            seen,
            description: sentence === "" ? null : sentence,
            knowledgeDomains: topics,
          })
        }
      >
        Save
      </Button>
    </form>
  );
}
