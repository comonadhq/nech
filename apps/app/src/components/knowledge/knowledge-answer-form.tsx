"use client";

import { Alert, Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { Choice, TextField } from "../workspace-chrome";
import { submitKnowledgeAnswer } from "./knowledge-api";
import {
  buildKnowledgeAnswerPayload,
  isKnowledgeAnswerOutcome,
  KNOWLEDGE_OUTCOMES,
  outcomeCarriesContent,
  type KnowledgeAnswerOutcome,
  type Source,
} from "./knowledge-model";
import { SourceEditor } from "./source-controls";

export function KnowledgeAnswerForm({
  workspaceSlug,
  knowledgeRequestId,
  onSaved,
}: {
  readonly workspaceSlug: string;
  readonly knowledgeRequestId: string;
  readonly onSaved: () => void;
}): React.JSX.Element {
  const [outcome, setOutcome] =
    React.useState<KnowledgeAnswerOutcome>("answered");
  const [answer, setAnswer] = React.useState("");
  const [note, setNote] = React.useState("");
  const [asOfAt, setAsOfAt] = React.useState("");
  const [sources, setSources] = React.useState<readonly Source[]>([]);
  const [uncertaintiesText, setUncertaintiesText] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState("");
  const pendingKeyRef = React.useRef<PendingSubmissionKey | null>(null);

  const carriesContent = outcomeCarriesContent(outcome);

  const answerMutation = useMutation({
    mutationFn: async () => {
      const payload = buildKnowledgeAnswerPayload({
        outcome,
        answer,
        note,
        asOfAt,
        sources,
        uncertaintiesText,
      });
      const submission = resolveSubmissionKey(
        pendingKeyRef.current,
        JSON.stringify(payload),
        () => crypto.randomUUID(),
      );
      pendingKeyRef.current = submission;
      const result = await submitKnowledgeAnswer({
        workspaceSlug,
        knowledgeRequestId,
        payload,
        idempotencyKey: submission.key,
      });
      if (result.ok) {
        pendingKeyRef.current = null;
        return result;
      }
      if (!isAmbiguousSubmissionStatus(result.status)) {
        pendingKeyRef.current = null;
      }
      return result;
    },
    onMutate: () => {
      setErrorMessage("");
    },
    onSuccess: (result) => {
      if (result.ok) {
        onSaved();
        return;
      }
      setErrorMessage(result.message);
    },
  });

  return (
    <div className="space-y-3">
      <Choice
        label="Outcome"
        value={outcome}
        options={KNOWLEDGE_OUTCOMES}
        onChange={(value) => {
          if (!isKnowledgeAnswerOutcome(value)) return;
          setOutcome(value);
          if (!outcomeCarriesContent(value)) {
            setAnswer("");
            setNote("");
            setAsOfAt("");
            setSources([]);
            setUncertaintiesText("");
          }
        }}
      />
      {carriesContent ? (
        <>
          <TextField
            label="Answer"
            value={answer}
            multiline
            onChange={setAnswer}
          />
          <TextField label="Note" value={note} onChange={setNote} />
          <TextField
            label="As of (UTC ISO timestamp)"
            value={asOfAt}
            onChange={setAsOfAt}
          />
          <TextField
            label="Uncertainties (one per line)"
            multiline
            value={uncertaintiesText}
            onChange={setUncertaintiesText}
          />
          <SourceEditor value={sources} onChange={setSources} />
        </>
      ) : null}
      <Button
        disabled={
          answerMutation.isPending || (carriesContent && !answer.trim())
        }
        onClick={() => void answerMutation.mutateAsync()}
      >
        Send answer
      </Button>
      {errorMessage ? <Alert tone="danger">{errorMessage}</Alert> : null}
    </div>
  );
}
