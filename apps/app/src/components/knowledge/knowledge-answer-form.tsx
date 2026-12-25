"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import { ChevronDown } from "lucide-react";
import * as React from "react";
import type { ItemMemory } from "../../lib/item-memory";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { useItemDraft } from "../use-item-draft";
import { Choice, TextField } from "../workspace-chrome";
import { submitKnowledgeAnswer } from "./knowledge-api";
import {
  buildKnowledgeAnswerPayload,
  isKnowledgeAnswerOutcome,
  KNOWLEDGE_OUTCOMES,
  OUTCOME_WORDS,
  outcomeCarriesContent,
  type KnowledgeAnswerFormInput,
} from "./knowledge-model";
import { SourceEditor } from "./source-controls";

export interface KnowledgeDraft extends KnowledgeAnswerFormInput {
  readonly pending: PendingSubmissionKey | null;
  readonly isSending: boolean;
  readonly isUnknown: boolean;
  readonly error: string;
}

const EMPTY_DRAFT: KnowledgeDraft = {
  outcome: "answered",
  answer: "",
  note: "",
  asOfAt: "",
  sources: [],
  uncertaintiesText: "",
  pending: null,
  isSending: false,
  isUnknown: false,
  error: "",
};

export function KnowledgeAnswerForm({
  workspaceSlug,
  knowledgeRequestId,
  memory,
  foldsDetails = false,
  onSaved,
  onNotSaved,
}: {
  readonly workspaceSlug: string;
  readonly knowledgeRequestId: string;
  readonly memory?: ItemMemory<KnowledgeDraft>;
  readonly foldsDetails?: boolean;
  readonly onSaved: () => void;
  readonly onNotSaved?: (reason: string) => void;
}): React.JSX.Element {
  const { draft, read, write } = useItemDraft(
    memory,
    knowledgeRequestId,
    EMPTY_DRAFT,
  );
  const change = (next: Partial<KnowledgeAnswerFormInput>) =>
    write({ ...read(), ...next, error: "" });
  const carriesContent = outcomeCarriesContent(draft.outcome);
  const isLocked = draft.isSending || draft.isUnknown;

  async function send() {
    const now = read();
    if (now.isSending) return;
    const payload = buildKnowledgeAnswerPayload(now);
    const pending = resolveSubmissionKey(
      now.pending,
      JSON.stringify(payload),
      () => crypto.randomUUID(),
    );
    write({ ...now, pending, isSending: true, isUnknown: false, error: "" });
    const result = await submitKnowledgeAnswer({
      workspaceSlug,
      knowledgeRequestId,
      payload,
      idempotencyKey: pending.key,
    });
    if (result.ok) {
      write(EMPTY_DRAFT);
      onSaved();
      return;
    }
    const isUnknown = isAmbiguousSubmissionStatus(result.status);
    const error = isUnknown
      ? "The result is unknown. Send again to finish. The server counts your answer only once."
      : result.message;
    write({
      ...read(),
      pending: isUnknown ? pending : null,
      isSending: false,
      isUnknown,
      error,
    });
    onNotSaved?.(error);
  }

  const details = (
    <div className="space-y-3">
      <TextField
        label="Note"
        value={draft.note}
        onChange={(note) => change({ note })}
      />
      <TextField
        label="As of (UTC ISO timestamp)"
        value={draft.asOfAt}
        onChange={(asOfAt) => change({ asOfAt })}
      />
      <TextField
        label="Uncertainties (one per line)"
        multiline
        value={draft.uncertaintiesText}
        onChange={(uncertaintiesText) => change({ uncertaintiesText })}
      />
      <SourceEditor
        value={draft.sources}
        onChange={(sources) => change({ sources })}
      />
    </div>
  );
  return (
    <div className="space-y-3">
      <fieldset disabled={isLocked} className="space-y-3">
        <legend className="sr-only">Your answer</legend>
        <Choice
          label="Outcome"
          value={draft.outcome}
          disabled={isLocked}
          options={KNOWLEDGE_OUTCOMES.map((id) => ({
            id,
            label: OUTCOME_WORDS[id],
          }))}
          onChange={(outcome) => {
            if (!isKnowledgeAnswerOutcome(outcome)) return;
            write(
              outcomeCarriesContent(outcome)
                ? { ...read(), outcome, error: "" }
                : { ...EMPTY_DRAFT, outcome },
            );
          }}
        />
        {carriesContent ? (
          <>
            <TextField
              label="Answer"
              value={draft.answer}
              multiline
              onChange={(answer) => change({ answer })}
            />
            {foldsDetails ? (
              <Collapsible>
                <CollapsibleTrigger className="min-h-10 w-auto justify-start gap-1.5 text-ink-secondary">
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  Add a note, a date or a source
                </CollapsibleTrigger>
                <CollapsiblePanel>{details}</CollapsiblePanel>
              </Collapsible>
            ) : (
              details
            )}
          </>
        ) : null}
      </fieldset>
      {draft.isUnknown ? null : (
        <Button
          size="lg"
          disabled={
            draft.isSending || (carriesContent && draft.answer.trim() === "")
          }
          onClick={() => void send()}
        >
          Send answer
        </Button>
      )}
      {draft.error === "" ? null : (
        <Alert tone={draft.isUnknown ? "warning" : "danger"}>
          <AlertDescription>{draft.error}</AlertDescription>
          {draft.isUnknown ? (
            <Button
              className="mt-2"
              size="lg"
              data-decision="send-again"
              onClick={() => void send()}
            >
              Send again
            </Button>
          ) : null}
        </Alert>
      )}
    </div>
  );
}
