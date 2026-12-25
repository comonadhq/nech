"use client";

import type { WaitingItemDto } from "@nech/contracts";
import { Alert, AlertDescription, Button, Label, Textarea } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import { mayDecide } from "../../lib/decision-guard";
import {
  buildItemActionBody,
  describeRefusal,
  findTextProblem,
  nameTextField,
  type ItemAction,
} from "../../lib/item-actions";
import {
  describeHandoffContent,
  describeRequestContent,
  type ItemContent,
} from "../../lib/item-content";
import type { ItemMemory } from "../../lib/item-memory";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import {
  fetchHandoffDetail,
  submitHandoffTransition,
} from "../handoffs/handoffs-api";
import { PlainParameters } from "../plain-parameters";
import { useOptionalWorkspaceId } from "../providers";
import {
  fetchRequestDetail,
  submitRequestTransition,
} from "../requests/requests-api";
import { useDecisionGuard } from "../use-decision-guard";
import { useItemDraft } from "../use-item-draft";
import { useSteadyPress } from "../use-steady-press";
import { useWorkspaceEvent } from "../workspace-chrome";
import { DetailFailure, NoLongerWaits } from "./detail-states";

interface UnsentAction {
  readonly action: ItemAction;
  readonly body: Readonly<Record<string, string | number>>;
  readonly key: string;
  readonly version: string;
}

export interface ItemDraft {
  readonly text: string;
  readonly sending: UnsentAction | null;
  readonly unresolved: UnsentAction | null;
  readonly refusal: string | null;
}

const EMPTY_DRAFT: ItemDraft = {
  text: "",
  sending: null,
  unresolved: null,
  refusal: null,
};

async function sendAction(
  workspaceSlug: string,
  item: WaitingItemDto,
  { action, body, key }: UnsentAction,
) {
  const common = {
    workspaceSlug,
    action: action.action,
    idempotencyKey: key,
    extra: body,
  };
  return item.kind === "request"
    ? submitRequestTransition({ ...common, requestId: item.itemId })
    : submitHandoffTransition({ ...common, handoffId: item.itemId });
}

export function ItemDecision({
  item,
  isGone,
  workspaceSlug,
  viewerParticipantId,
  memory,
  onEngage,
  onDecided,
  onNotDecided,
  onChanged,
}: {
  readonly item: WaitingItemDto;
  readonly isGone: boolean;
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly memory: ItemMemory<ItemDraft>;
  readonly onEngage: () => void;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (text: string) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const detail = useQuery({
    queryKey: ["waiting-item", workspaceScope, item.kind, item.itemId],
    retry: false,
    queryFn: async ({ signal }) =>
      item.kind === "request"
        ? {
            kind: "request" as const,
            detail: await fetchRequestDetail({
              workspaceSlug,
              requestId: item.itemId,
              signal,
            }),
          }
        : {
            kind: "handoff" as const,
            detail: await fetchHandoffDetail({
              workspaceSlug,
              handoffId: item.itemId,
              signal,
            }),
          },
  });
  const { data, isError, refetch } = detail;
  useWorkspaceEvent(["requests", "handoffs"], () => void refetch());
  const content: ItemContent | undefined = React.useMemo(() => {
    if (data === undefined || isError) return undefined;
    return data.kind === "request"
      ? describeRequestContent(data.detail, item, viewerParticipantId)
      : describeHandoffContent(data.detail, item, viewerParticipantId);
  }, [data, isError, item, viewerParticipantId]);
  const actions = isGone ? [] : (content?.actions ?? []);
  const choiceId =
    content === undefined
      ? null
      : [item.itemId, ...actions.map(({ action }) => action)].join();
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isReady = choiceId !== null && mayDecide(guard, choiceId);

  const store = useItemDraft(memory, item.itemId, EMPTY_DRAFT);
  const { read, write } = store;
  const isSettled =
    content !== undefined &&
    store.draft.unresolved !== null &&
    store.draft.unresolved.version !== content.version;
  React.useEffect(() => {
    if (isSettled) write(EMPTY_DRAFT);
  }, [isSettled, write]);
  const draft = isSettled ? EMPTY_DRAFT : store.draft;
  const { unresolved } = draft;
  const isBusy = draft.sending !== null;

  const [hint, setHint] = React.useState<string | null>(null);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const buttonsRef = React.useRef<HTMLDivElement>(null);
  const noticeRef = React.useRef<HTMLDivElement>(null);
  const isSteadyPress = useSteadyPress(buttonsRef, {
    isActive: actions.length > 0,
    countsScroll: false,
  });
  const textId = React.useId();
  const readinessId = React.useId();
  const hasNotice = unresolved !== null || draft.refusal !== null;
  React.useEffect(() => {
    if (hasNotice && document.activeElement === document.body)
      noticeRef.current?.focus();
  }, [hasNotice]);

  async function send(unsent: UnsentAction) {
    if (read().sending !== null || !isReady) return;
    onEngage();
    write({ ...read(), sending: unsent, unresolved: null, refusal: null });
    const result = await sendAction(workspaceSlug, item, unsent);
    tellGuard("answered");
    if (result.ok) {
      write(EMPTY_DRAFT);
      onDecided(`${unsent.action.done}. ${item.title}`);
      return;
    }
    if (isAmbiguousSubmissionStatus(result.status)) {
      write({ ...read(), sending: null, unresolved: unsent });
      onNotDecided(
        `${item.title}: The result is unknown. Open it, and send again.`,
      );
      return;
    }
    const refusal = describeRefusal(result.status);
    write({ ...read(), sending: null, refusal });
    onNotDecided(`${item.title}: ${refusal}`);
    void refetch();
    onChanged();
  }

  function press(
    event: { readonly detail: number },
    action: ItemAction,
    { leaseToken, isDeadlineOver, version }: ItemContent,
  ) {
    if (!isSteadyPress(event)) {
      setHint("The page moved. Select again.");
      return;
    }
    const problem = findTextProblem(action, draft.text);
    setHint(problem);
    if (problem !== null) {
      textRef.current?.focus();
      return;
    }
    void send({
      action,
      body: buildItemActionBody(action, draft.text, {
        leaseToken,
        isDeadlineOver,
      }),
      key: crypto.randomUUID(),
      version,
    });
  }

  if (content === undefined)
    return isError ? (
      <DetailFailure
        reason="Unable to read this now."
        onRetry={() => void refetch()}
      />
    ) : (
      <p className="text-sm text-ink-secondary">Loading the details</p>
    );

  return (
    <div className="space-y-4">
      {content.sections.map((section) => (
        <section key={section.label} className="space-y-1 text-sm text-ink">
          <h3 className="font-semibold">{section.label}</h3>
          {section.kind === "text" ? (
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {showHiddenCharacters(section.text)}
            </p>
          ) : (
            <PlainParameters parameters={section.data} isOpen />
          )}
        </section>
      ))}
      {actions.length === 0 ? (
        <NoLongerWaits />
      ) : (
        <>
          {item.isPeerGone ? (
            <p className="text-sm text-ink-secondary">
              {item.from.displayName} is not in this chat any more, so you have
              fewer choices.
            </p>
          ) : null}
          {content.isDeadlineOver &&
          actions.some(({ renewsDeadline }) => renewsDeadline) ? (
            <p className="text-sm text-ink-secondary">
              The deadline is over. When you send it back, it gets 3 more days.
            </p>
          ) : null}
          <div className="space-y-1">
            <Label htmlFor={textId}>{nameTextField(actions)}</Label>
            <Textarea
              ref={textRef}
              id={textId}
              value={draft.text}
              disabled={isBusy || unresolved !== null}
              onChange={(event) => {
                write({ ...read(), text: event.target.value });
                setHint(null);
              }}
            />
          </div>
          <div ref={buttonsRef} className="flex flex-wrap gap-2">
            {actions.map((action, index) => (
              <Button
                key={action.action}
                size="lg"
                variant={index === 0 ? "primary" : "secondary"}
                className="h-auto min-h-10 whitespace-normal"
                aria-describedby={readinessId}
                data-decision={
                  action.action === "decline"
                    ? "decline"
                    : index === 0
                      ? "approve"
                      : undefined
                }
                disabled={isBusy || !isReady || unresolved !== null}
                onClick={(event) => press(event, action, content)}
              >
                {action.label}
              </Button>
            ))}
          </div>
          <p
            id={readinessId}
            aria-live="polite"
            data-testid="item-readiness"
            className="text-xs text-ink-secondary"
          >
            {isBusy
              ? "Your decision is on its way."
              : (hint ??
                (isReady
                  ? "The buttons work now."
                  : "The buttons work in a moment."))}
          </p>
        </>
      )}
      <div
        ref={noticeRef}
        tabIndex={-1}
        className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {unresolved === null ? null : (
          <Alert tone="warning">
            <AlertDescription>
              The result is unknown. Send again to finish. The server counts it
              only once.
            </AlertDescription>
            <Button
              className="mt-2"
              size="lg"
              data-decision="send-again"
              disabled={isBusy || !isReady}
              onClick={() => void send(unresolved)}
            >
              Send again
            </Button>
          </Alert>
        )}
        {unresolved !== null || draft.refusal === null ? null : (
          <Alert tone="danger">
            <AlertDescription>{draft.refusal}</AlertDescription>
          </Alert>
        )}
      </div>
    </div>
  );
}
