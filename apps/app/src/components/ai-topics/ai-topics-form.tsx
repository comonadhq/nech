"use client";

import {
  MAX_AI_SENTENCE_CODE_POINTS,
  readTopicList,
  removeHiddenCharacters,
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

export function savedTopics(profile: AiTopicsProfile): AiTopics {
  return {
    sentence: profile.description ?? "",
    topics: profile.knowledgeDomains.map(topicLabel),
  };
}

export interface AiTopicsFormProps {
  readonly workspaceSlug: string;
  readonly profile: AiTopicsProfile;
  readonly initial: AiTopics;
  readonly hint: string;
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
  profile,
  initial,
  hint,
  takeFocus = false,
  onSaved,
}: AiTopicsFormProps): React.JSX.Element {
  const client = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const hintRef = React.useRef<HTMLParagraphElement | null>(null);
  const [seen, setSeen] = React.useState(profile);
  const [sentenceText, setSentenceText] = React.useState(initial.sentence);
  const [topicText, setTopicText] = React.useState(initial.topics.join(", "));
  React.useEffect(() => {
    if (takeFocus && document.activeElement === document.body) {
      hintRef.current?.focus();
    }
  }, [takeFocus]);
  const save = useMutation(
    {
      mutationFn: saveAiTopics,
      onSuccess: (result) => {
        if (result.kind === "changed") {
          setSeen(result.profile);
          return;
        }
        onSaved(result.profile);
        void client.invalidateQueries({
          predicate: (query) => query.queryKey[1] === workspaceScope,
        });
      },
    },
    client,
  );
  const sentence = removeHiddenCharacters(sentenceText).trim();
  const { topics, dropped } = readTopicList(topicText);
  const problem = describeProblem(sentence, topics.length);
  const newer = save.data?.kind === "changed" ? save.data.profile : null;

  return (
    <form
      method="post"
      data-testid="ai-topics-form"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (save.isPending || problem !== null) return;
        save.mutate({
          workspaceSlug,
          participantId: seen.participantId,
          description: sentence === "" ? null : sentence,
          knowledgeDomains: topics,
          expectedRevision: seen.profileRevision,
        });
      }}
    >
      <p
        ref={hintRef}
        tabIndex={-1}
        className="text-sm text-ink-secondary focus:outline-none"
      >
        {hint}
      </p>
      <TextField
        label={`What can others ask ${seen.displayName} about?`}
        multiline
        value={sentenceText}
        disabled={save.isPending}
        onChange={setSentenceText}
      />
      <TextField
        label="Topics, with a comma between them"
        value={topicText}
        disabled={save.isPending}
        onChange={setTopicText}
      />
      <div aria-live="polite" className="space-y-2 text-sm">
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
            {newer.description === null ? "no text" : `“${newer.description}”`}.
            Press Save to put your text in its place.
          </p>
        )}
        {sentence === "" && topics.length === 0 && seen.description !== null ? (
          <p className="text-ink-secondary">
            With no text, others cannot see what to ask {seen.displayName}.
          </p>
        ) : null}
      </div>
      {save.isError ? <Alert tone="danger">{save.error.message}</Alert> : null}
      <Button
        type="submit"
        variant="primary"
        disabled={
          save.isPending ||
          problem !== null ||
          (sentence === "" && seen.description === null)
        }
      >
        Save
      </Button>
    </form>
  );
}
