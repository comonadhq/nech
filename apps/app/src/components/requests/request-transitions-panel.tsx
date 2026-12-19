"use client";

import type { RequestSummaryDto } from "@nech/contracts";
import { Button, Input, Label, Textarea } from "@nech/ui";
import * as React from "react";
import { getAssigneeRequestActions } from "../../lib/m4-client-model";

interface RequestTransitionsPanelProps {
  readonly req: RequestSummaryDto;
  readonly isRequester: boolean;
  readonly isAssignee: boolean;
  readonly canManageWorkspace: boolean;
  readonly busyAction: boolean;
  readonly changed: boolean;
  readonly transitionNote: string;
  readonly responseText: string;
  readonly onTransitionNoteChange: (value: string) => void;
  readonly onResponseTextChange: (value: string) => void;
  readonly onTransition: (
    requestId: string,
    action: string,
    extra?: Readonly<Record<string, unknown>>,
  ) => void;
}

export function RequestTransitionsPanel({
  req,
  isRequester,
  isAssignee,
  canManageWorkspace,
  busyAction,
  changed,
  transitionNote,
  responseText,
  onTransitionNoteChange,
  onResponseTextChange,
  onTransition,
}: RequestTransitionsPanelProps): React.JSX.Element {
  const assigneeActions = getAssigneeRequestActions(req.status);
  const trimmedNote = transitionNote.trim();

  return (
    <div className="space-y-3 rounded-lg border border-edge p-3">
      <h2 className="text-sm font-semibold text-ink">Transitions</h2>
      <div className="space-y-1.5">
        <Label htmlFor="request-note-input">
          Note, question, answer, feedback, or reason
        </Label>
        <Input
          id="request-note-input"
          value={transitionNote}
          onChange={(e) => onTransitionNoteChange(e.target.value)}
          placeholder="Optional note or required prompt..."
          disabled={busyAction}
        />
      </div>

      {isAssignee && assigneeActions.canRespond ? (
        <div className="space-y-1.5">
          <Label htmlFor="request-response-input">Response text</Label>
          <Textarea
            id="request-response-input"
            rows={2}
            value={responseText}
            onChange={(e) => onResponseTextChange(e.target.value)}
            placeholder="Enter response deliverable..."
            disabled={busyAction}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {isAssignee && assigneeActions.canAccept ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAction || changed}
            onClick={() => onTransition(req.id, "accept")}
          >
            Accept
          </Button>
        ) : null}
        {isAssignee && assigneeActions.canDecline ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busyAction || changed}
            onClick={() =>
              onTransition(
                req.id,
                "decline",
                trimmedNote !== "" ? { reason: trimmedNote } : {},
              )
            }
          >
            Decline
          </Button>
        ) : null}
        {isAssignee && assigneeActions.canRespond ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAction || changed || responseText.trim() === ""}
            onClick={() =>
              onTransition(req.id, "respond", {
                text: responseText.trim(),
              })
            }
          >
            {req.claimable ? "Respond" : "Submit response"}
          </Button>
        ) : null}
        {isAssignee && assigneeActions.canAskInput ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busyAction || changed || trimmedNote === ""}
            onClick={() =>
              onTransition(req.id, "ask_input", {
                question: trimmedNote,
              })
            }
          >
            {req.claimable ? "Ask for input" : "Ask input"}
          </Button>
        ) : null}
        {isAssignee && assigneeActions.canFail ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busyAction || changed}
            onClick={() =>
              onTransition(
                req.id,
                "fail",
                trimmedNote !== "" ? { reason: trimmedNote } : {},
              )
            }
          >
            {req.claimable ? "Fail" : "Mark failed"}
          </Button>
        ) : null}
        {isRequester && req.status === "needs_input" ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busyAction || changed || trimmedNote === ""}
            onClick={() =>
              onTransition(req.id, "provide_input", {
                answer: trimmedNote,
              })
            }
          >
            Provide input
          </Button>
        ) : null}
        {isRequester && req.status === "submitted" ? (
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busyAction}
              onClick={() =>
                onTransition(
                  req.id,
                  "complete",
                  trimmedNote !== "" ? { note: trimmedNote } : {},
                )
              }
            >
              Complete
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busyAction || changed || trimmedNote === ""}
              onClick={() =>
                onTransition(req.id, "return", {
                  feedback: trimmedNote,
                })
              }
            >
              Return for changes
            </Button>
          </>
        ) : null}
        {isRequester ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busyAction || changed}
            onClick={() =>
              onTransition(
                req.id,
                "cancel",
                trimmedNote !== "" ? { reason: trimmedNote } : {},
              )
            }
          >
            Cancel request
          </Button>
        ) : null}
        {canManageWorkspace && !isRequester ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busyAction || changed}
            onClick={() =>
              onTransition(
                req.id,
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
