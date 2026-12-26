"use client";

import type { GetKnowledgeRequestResponseDto } from "@nech/contracts";
import {
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import { ChevronDown } from "lucide-react";
import * as React from "react";
import { mayDecide } from "../../lib/decision-guard";
import type { ItemMemory } from "../../lib/item-memory";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { DecisionNotice } from "../decision-notice";
import { useDecisionGuard } from "../use-decision-guard";
import { useItemDraft } from "../use-item-draft";
import { usePressCheck } from "../use-press-check";
import { Choice, TextField } from "../workspace-chrome";
import { submitKnowledgeAnswer } from "./knowledge-api";
import {
  buildKnowledgeAnswerPayload,
  didAnswerArrive,
  findAnswerProblem,
  isKnowledgeAnswerOutcome,
  KNOWLEDGE_OUTCOMES,
  OUTCOME_WORDS,
  outcomeCarriesContent,
  type KnowledgeAnswerFormInput,
} from "./knowledge-model";
import { nameSource, SourceEditor } from "./source-controls";

export interface KnowledgeDraft extends KnowledgeAnswerFormInput {
  readonly pending: PendingSubmissionKey | null;
  readonly isSending: boolean;
  readonly isUnknown: boolean;
  readonly refusal: string | null;
}

export const UNSENT_WORDS = {
  unsent:
    "This text did not go out. You can copy it, or write it in the thread.",
  unknown:
    "Nech does not know if this text went out. Look in the thread before you send it again.",
} as const;

const EMPTY_DRAFT: KnowledgeDraft = {
  outcome: "answered",
  answer: "",
  note: "",
  asOfDate: "",
  sources: [],
  uncertaintiesText: "",
  pending: null,
  isSending: false,
  isUnknown: false,
  refusal: null,
};

export const listUnsentTexts = ({
  answer,
  note,
  uncertaintiesText,
}: KnowledgeDraft): readonly string[] =>
  [answer, note, uncertaintiesText].filter((text) => text.trim() !== "");

function listUnsentDetails({
  note,
  asOfDate,
  uncertaintiesText,
  sources,
}: KnowledgeDraft): readonly (readonly [string, string])[] {
  return (
    [
      ["Note", note],
      ["True on this date", asOfDate],
      ["Uncertainties", uncertaintiesText],
      ["Sources", sources.map(nameSource).join("\n")],
    ] as const
  ).filter(([, text]) => text.trim() !== "");
}

export function KnowledgeAnswerForm({
  workspaceSlug,
  knowledgeRequestId,
  memory,
  foldsDetails = false,
  isClosed = false,
  isOver = isClosed,
  response,
  onSaved,
  onNotSaved,
}: {
  readonly workspaceSlug: string;
  readonly knowledgeRequestId: string;
  readonly memory: ItemMemory<KnowledgeDraft>;
  readonly foldsDetails?: boolean;
  readonly isClosed?: boolean;
  readonly isOver?: boolean;
  readonly response?: GetKnowledgeRequestResponseDto["response"];
  readonly onSaved: () => void;
  readonly onNotSaved?: (refusal: string | null) => void;
}): React.JSX.Element | null {
  const { draft, read, write, forget } = useItemDraft(
    memory,
    knowledgeRequestId,
    EMPTY_DRAFT,
  );
  const change = (next: Partial<KnowledgeAnswerFormInput>) =>
    write({ ...read(), ...next, refusal: null });
  const carriesContent = outcomeCarriesContent(draft.outcome);
  const isLocked = !isClosed && (draft.isSending || draft.isUnknown);
  const { guard, tellGuard } = useDecisionGuard(knowledgeRequestId);
  const isReady = mayDecide(guard, knowledgeRequestId);
  const [hasDetailsAtFirst] = React.useState(
    () => listUnsentDetails(draft).length > 0,
  );
  const wasSending = React.useRef(draft.isSending);
  React.useLayoutEffect(() => {
    if (wasSending.current && !draft.isSending) tellGuard("answered");
    wasSending.current = draft.isSending;
  }, [draft.isSending, tellGuard]);
  const hasArrived = isClosed && didAnswerArrive(draft, response);
  const mayForget = hasArrived && !draft.isSending;
  React.useEffect(() => {
    if (mayForget) forget();
  }, [mayForget, forget]);
  const press = usePressCheck(!isClosed);
  const readinessId = React.useId();

  async function send() {
    const now = read();
    if (now.isSending || !isReady) return;
    const payload = buildKnowledgeAnswerPayload(now);
    const pending = resolveSubmissionKey(
      now.pending,
      JSON.stringify(payload),
      () => crypto.randomUUID(),
    );
    write({
      ...now,
      pending,
      isSending: true,
      isUnknown: false,
      refusal: null,
    });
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
    write({
      ...read(),
      pending: isUnknown ? pending : null,
      isSending: false,
      isUnknown,
      refusal: isUnknown ? null : result.message,
    });
    onNotSaved?.(isUnknown ? null : result.message);
  }

  const details = (
    <div className="space-y-3">
      <TextField
        label="Note"
        value={draft.note}
        onChange={(note) => change({ note })}
      />
      <TextField
        label="True on this date"
        isDate
        value={draft.asOfDate}
        onChange={(asOfDate) => change({ asOfDate })}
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
  const unsentDetails = listUnsentDetails(draft);
  if (
    hasArrived ||
    (isClosed && draft.answer.trim() === "" && unsentDetails.length === 0)
  )
    return null;
  return (
    <div className="space-y-3">
      {isOver && !draft.isSending ? (
        <p className="text-sm">
          {UNSENT_WORDS[draft.isUnknown ? "unknown" : "unsent"]}
        </p>
      ) : null}
      <fieldset disabled={isLocked} className="space-y-3">
        <legend className="sr-only">Your answer</legend>
        {isClosed ? null : (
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
                  ? { ...read(), outcome, refusal: null }
                  : { ...EMPTY_DRAFT, outcome },
              );
            }}
          />
        )}
        {carriesContent ? (
          <>
            <TextField
              label="Answer"
              value={draft.answer}
              multiline
              isReadOnly={isClosed}
              onChange={(answer) => change({ answer })}
            />
            {isClosed ? (
              unsentDetails.map(([label, text]) => (
                <TextField
                  key={label}
                  label={label}
                  value={text}
                  multiline
                  isReadOnly
                  onChange={() => {}}
                />
              ))
            ) : foldsDetails ? (
              <Collapsible defaultOpen={hasDetailsAtFirst}>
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
      {isClosed ? null : (
        <div ref={press.placeRef} className="space-y-3">
          <Button
            size="lg"
            aria-describedby={readinessId}
            disabled={
              isLocked ||
              !isReady ||
              (carriesContent && draft.answer.trim() === "")
            }
            onClick={(event) => {
              if (!press.isMeant(event)) return;
              const problem = findAnswerProblem(
                draft,
                new Date().toISOString().slice(0, 10),
              );
              press.setHint(problem);
              if (problem === null) void send();
            }}
          >
            Send answer
          </Button>
          <p
            ref={press.readinessRef}
            id={readinessId}
            tabIndex={-1}
            aria-live="polite"
            className="text-xs text-ink-secondary"
          >
            {draft.isSending
              ? "Your answer is on its way."
              : draft.isUnknown
                ? "Send again first."
                : press.hint}
          </p>
          <DecisionNotice
            isUnknown={draft.isUnknown}
            refusal={draft.refusal}
            canSend={!draft.isSending && isReady}
            onSendAgain={(event) => {
              if (press.isMeant(event)) void send();
            }}
          />
        </div>
      )}
    </div>
  );
}
