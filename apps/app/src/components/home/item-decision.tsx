"use client";

import type { WaitingItemDto } from "@nech/contracts";
import { Alert, AlertDescription, Button, Label, Textarea } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import { mayDecide } from "../../lib/decision-guard";
import { buildItemActionBody, type ItemAction } from "../../lib/item-actions";
import {
  describeHandoffContent,
  describeRequestContent,
  type ItemContent,
} from "../../lib/item-content";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { readApiError } from "../../lib/shared";
import {
  fetchHandoffDetail,
  submitHandoffTransition,
} from "../handoffs/handoffs-api";
import { useOptionalWorkspaceId } from "../providers";
import {
  fetchRequestDetail,
  submitRequestTransition,
} from "../requests/requests-api";
import { useDecisionGuard } from "../use-decision-guard";
import { useWorkspaceEvent } from "../workspace-chrome";

export interface UnsentAction {
  readonly action: ItemAction;
  readonly body: Readonly<Record<string, string | number>>;
  readonly key: string;
}

export interface ItemDraft {
  readonly text: string;
  readonly unresolved: UnsentAction | null;
}

const EMPTY_DRAFT: ItemDraft = { text: "", unresolved: null };

type ActionResult =
  | { readonly kind: "confirmed" }
  | { readonly kind: "unknown" }
  | { readonly kind: "refused"; readonly reason: string };

async function sendAction(
  workspaceSlug: string,
  item: WaitingItemDto,
  { action, body, key }: UnsentAction,
): Promise<ActionResult> {
  const common = {
    workspaceSlug,
    action: action.action,
    idempotencyKey: key,
    extra: body,
  };
  const result =
    item.kind === "request"
      ? await submitRequestTransition({ ...common, requestId: item.itemId })
      : await submitHandoffTransition({ ...common, handoffId: item.itemId });
  if (result.ok) return { kind: "confirmed" };
  if (isAmbiguousSubmissionStatus(result.status)) return { kind: "unknown" };
  return {
    kind: "refused",
    reason:
      "message" in result
        ? result.message
        : readApiError(result.raw, "The server refused this action."),
  };
}

export function ItemDecision({
  item,
  workspaceSlug,
  viewerParticipantId,
  memory,
  onEngage,
  onDecided,
  onChanged,
}: {
  readonly item: WaitingItemDto;
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly memory: Map<string, ItemDraft>;
  readonly onEngage: () => void;
  readonly onDecided: (text: string) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const detail = useQuery<ItemContent>({
    queryKey: ["waiting-item", workspaceScope, item.kind, item.itemId],
    retry: false,
    queryFn: async ({ signal }) =>
      item.kind === "request"
        ? describeRequestContent(
            await fetchRequestDetail({
              workspaceSlug,
              requestId: item.itemId,
              signal,
            }),
            viewerParticipantId,
          )
        : describeHandoffContent(
            await fetchHandoffDetail({
              workspaceSlug,
              handoffId: item.itemId,
              signal,
            }),
            viewerParticipantId,
          ),
  });
  useWorkspaceEvent(["requests", "handoffs"], () => void detail.refetch());
  const content = detail.data;
  const choiceId =
    content === undefined
      ? null
      : [item.itemId, ...content.actions.map(({ action }) => action)].join();
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isReady = choiceId !== null && mayDecide(guard, choiceId);
  const [draft, setDraft] = React.useState(
    () => memory.get(item.itemId) ?? EMPTY_DRAFT,
  );
  const keep = (next: ItemDraft) => {
    memory.set(item.itemId, next);
    setDraft(next);
  };
  const [notice, setNotice] = React.useState<string | null>(null);
  const [missingText, setMissingText] = React.useState<string | null>(null);
  const [isBusy, setIsBusy] = React.useState(false);
  const isSending = React.useRef(false);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const textId = React.useId();
  const readinessId = React.useId();

  async function send(unsent: UnsentAction) {
    if (isSending.current || content === undefined) return;
    if (!isReady) return;
    onEngage();
    isSending.current = true;
    setIsBusy(true);
    setNotice(null);
    const result = await sendAction(workspaceSlug, item, unsent);
    isSending.current = false;
    tellGuard("answered");
    setIsBusy(false);
    switch (result.kind) {
      case "confirmed":
        memory.delete(item.itemId);
        onDecided(`${unsent.action.done}. ${item.title}`);
        return;
      case "unknown":
        keep({ ...draft, unresolved: unsent });
        return;
      case "refused":
        keep({ ...draft, unresolved: null });
        setNotice(result.reason);
        void detail.refetch();
        onChanged();
        return;
      default: {
        const unhandled: never = result;
        return unhandled;
      }
    }
  }

  function press(action: ItemAction, leaseToken: number | null) {
    if (action.needsText && draft.text.trim() === "") {
      setMissingText(action.label);
      textRef.current?.focus();
      return;
    }
    void send({
      action,
      body: {
        ...buildItemActionBody(action, draft.text),
        ...(leaseToken === null ? {} : { leaseToken }),
      },
      key: crypto.randomUUID(),
    });
  }

  if (content === undefined)
    return detail.isError ? (
      <Alert tone="danger">
        <AlertDescription>
          {detail.error.message}{" "}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void detail.refetch()}
          >
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <p className="text-sm text-ink-secondary">Loading the details</p>
    );

  const { actions, leaseToken, sections } = content;
  const unresolved =
    actions.find(({ action }) => action === draft.unresolved?.action.action) ===
    undefined
      ? null
      : draft.unresolved;
  return (
    <div className="space-y-4">
      {sections.map(({ label, text }) => (
        <section key={label} className="space-y-1 text-sm text-ink">
          <h3 className="font-semibold">{label}</h3>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {showHiddenCharacters(text)}
          </p>
        </section>
      ))}
      {actions.length > 0 ? (
        <div className="space-y-1">
          <Label htmlFor={textId}>
            {actions.every(({ needsText }) => needsText)
              ? "Your answer"
              : "Note or question"}
          </Label>
          <Textarea
            ref={textRef}
            id={textId}
            value={draft.text}
            disabled={isBusy || unresolved !== null}
            onChange={(event) => {
              keep({ ...draft, text: event.target.value });
              setMissingText(null);
            }}
          />
          <p
            id={readinessId}
            aria-live="polite"
            className="text-xs text-ink-secondary"
          >
            {missingText !== null
              ? `Write your text first, then select "${missingText}".`
              : isReady
                ? "The buttons are ready."
                : "The buttons work in a moment."}
          </p>
        </div>
      ) : (
        <Alert tone="info">
          <AlertDescription>This no longer waits for you.</AlertDescription>
        </Alert>
      )}
      {notice === null ? null : (
        <Alert tone="danger">
          <AlertDescription>
            {notice} Nothing changed, and your text is still here.
          </AlertDescription>
        </Alert>
      )}
      {unresolved === null ? (
        <div className="flex flex-wrap gap-2">
          {actions.map((action, index) => (
            <Button
              key={action.action}
              size="lg"
              variant={index === 0 ? "primary" : "secondary"}
              className="h-auto min-h-10 whitespace-normal"
              aria-describedby={readinessId}
              data-decision={
                index === 0
                  ? "approve"
                  : action.action === "decline"
                    ? "decline"
                    : undefined
              }
              disabled={isBusy || !isReady}
              onClick={() => press(action, leaseToken)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      ) : (
        <Alert tone="warning">
          <AlertDescription>
            The result is unknown. Send again to finish. The server counts it
            only once.
          </AlertDescription>
          <Button
            className="mt-2"
            size="lg"
            disabled={isBusy || !isReady}
            onClick={() => void send(unresolved)}
          >
            Send again
          </Button>
        </Alert>
      )}
    </div>
  );
}
