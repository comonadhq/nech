"use client";

import type { HandoffSummaryDto } from "@nech/contracts";
import { Button, Input, Label, Textarea } from "@nech/ui";
import * as React from "react";
import { getRecipientHandoffActions } from "../../lib/m4-client-model";

interface HandoffTransitionsPanelProps {
  readonly handoff: HandoffSummaryDto;
  readonly isSender: boolean;
  readonly isRecipient: boolean;
  readonly canManageWorkspace: boolean;
  readonly busyAction: boolean;
  readonly transitionNote: string;
  readonly resultSummary: string;
  readonly onTransitionNoteChange: (value: string) => void;
  readonly onResultSummaryChange: (value: string) => void;
  readonly onTransition: (
    handoffId: string,
    action: string,
    extra?: Readonly<Record<string, unknown>>,
  ) => void;
}

export function HandoffTransitionsPanel({
  handoff,
  isSender,
  isRecipient,
  canManageWorkspace,
  busyAction,
  transitionNote,
  resultSummary,
  onTransitionNoteChange,
  onResultSummaryChange,
  onTransition,
}: HandoffTransitionsPanelProps): React.JSX.Element {
  const recipientActions = getRecipientHandoffActions(handoff.status);
  const trimmedNote = transitionNote.trim();

  return (
    <div className="space-y-3 rounded-lg border border-edge p-3">
      <h2 className="text-sm font-semibold text-ink">Transitions</h2>
      <div className="space-y-1.5">
        <Label htmlFor="handoff-note-input">
          Note or clarification message
        </Label>
        <Input
          id="handoff-note-input"
          value={transitionNote}
          onChange={(e) => onTransitionNoteChange(e.target.value)}
          placeholder="Optional note or required clarification..."
          disabled={busyAction}
        />
      </div>

      {isRecipient && recipientActions.canReturnResult ? (
        <div className="space-y-1.5">
          <Label htmlFor="handoff-result-input">Result summary</Label>
          <Textarea
            id="handoff-result-input"
            rows={2}
            value={resultSummary}
            onChange={(e) => onResultSummaryChange(e.target.value)}
            placeholder="Summarize the returned work..."
            disabled={busyAction}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {isRecipient && recipientActions.canAccept ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAction}
            onClick={() =>
              onTransition(
                handoff.id,
                "accept",
                trimmedNote !== "" ? { note: trimmedNote } : {},
              )
            }
          >
            Accept
          </Button>
        ) : null}

        {isRecipient && recipientActions.canReturnResult ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAction || resultSummary.trim() === ""}
            onClick={() =>
              onTransition(handoff.id, "return_result", {
                resultSummary: resultSummary.trim(),
                ...(trimmedNote !== "" ? { note: trimmedNote } : {}),
              })
            }
          >
            Return result
          </Button>
        ) : null}

        {isRecipient && recipientActions.canAskClarification ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busyAction || trimmedNote === ""}
            onClick={() =>
              onTransition(handoff.id, "ask_clarification", {
                note: trimmedNote,
              })
            }
          >
            Ask clarification
          </Button>
        ) : null}

        {isRecipient && recipientActions.canDecline ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busyAction}
            onClick={() =>
              onTransition(
                handoff.id,
                "decline",
                trimmedNote !== "" ? { note: trimmedNote } : {},
              )
            }
          >
            Decline
          </Button>
        ) : null}

        {isSender && handoff.status === "needs_clarification" ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAction || trimmedNote === ""}
            onClick={() =>
              onTransition(handoff.id, "provide_clarification", {
                note: trimmedNote,
              })
            }
          >
            Provide clarification
          </Button>
        ) : null}

        {isSender && handoff.status === "returned" ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAction}
            onClick={() =>
              onTransition(
                handoff.id,
                "complete",
                trimmedNote !== "" ? { note: trimmedNote } : {},
              )
            }
          >
            Complete
          </Button>
        ) : null}

        {isSender ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busyAction}
            onClick={() =>
              onTransition(
                handoff.id,
                "cancel",
                trimmedNote !== "" ? { note: trimmedNote } : {},
              )
            }
          >
            Cancel handoff
          </Button>
        ) : null}

        {canManageWorkspace && !isSender ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busyAction}
            onClick={() =>
              onTransition(
                handoff.id,
                "admin_cancel",
                trimmedNote !== "" ? { reason: trimmedNote } : {},
              )
            }
          >
            Admin cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}
