"use client";

import type { WaitingItemDto } from "@nech/contracts";
import { Alert, AlertDescription, Button, Label, Textarea } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import {
  describeButtons,
  doButtonsShow,
  mayDecide,
} from "../../lib/decision-guard";
import type { NotDecided } from "../../lib/decision-news";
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
  isDeadlineOver,
  type ItemContent,
} from "../../lib/item-content";
import type { ItemMemory } from "../../lib/item-memory";
import {
  isAmbiguousSubmissionStatus,
  parseGetHandoffResponse,
  parseGetRequestStatusResponse,
} from "../../lib/m4-client-model";
import { DecisionNotice } from "../decision-notice";
import { submitHandoffTransition } from "../handoffs/handoffs-api";
import { KeysHint } from "../keys-hint";
import { PlainParameters } from "../plain-parameters";
import { useOptionalWorkspaceId } from "../providers";
import { submitRequestTransition } from "../requests/requests-api";
import { useDecisionGuard } from "../use-decision-guard";
import { useItemDraft } from "../use-item-draft";
import { usePressCheck } from "../use-press-check";
import { useWorkspaceEvent } from "../workspace-chrome";
import {
  DetailFailure,
  NoLongerWaits,
  RefreshFailure,
} from "../list-page/detail-states";
import { AccessLostError, readWorkspace } from "../list-page/read-workspace";

export interface UnsentAction {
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
  isReadOnly,
  nowMs,
  workspaceSlug,
  viewerParticipantId,
  memory,
  onDecided,
  onNotDecided,
  onChanged,
}: {
  readonly item: WaitingItemDto;
  readonly isGone: boolean;
  readonly isReadOnly: boolean;
  readonly nowMs: number | null;
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly memory: ItemMemory<ItemDraft>;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { data, error, refetch } = useQuery({
    queryKey: ["waiting-item", workspaceScope, item.kind, item.itemId],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const read = {
        workspaceSlug,
        failure: "Unable to read this now.",
        signal,
      };
      return item.kind === "request"
        ? {
            kind: "request" as const,
            detail: await readWorkspace({
              ...read,
              path: `requests/${item.itemId}`,
              parse: parseGetRequestStatusResponse,
            }),
          }
        : {
            kind: "handoff" as const,
            detail: await readWorkspace({
              ...read,
              path: `handoffs/${item.itemId}`,
              parse: parseGetHandoffResponse,
            }),
          };
    },
  });
  useWorkspaceEvent(["requests", "handoffs"], () => void refetch());
  const hasAccess = !(error instanceof AccessLostError);
  const content: ItemContent | undefined = React.useMemo(() => {
    if (data === undefined || !hasAccess) return undefined;
    return data.kind === "request"
      ? describeRequestContent(data.detail, item, viewerParticipantId)
      : describeHandoffContent(data.detail, item, viewerParticipantId);
  }, [data, hasAccess, item, viewerParticipantId]);
  const allActions = isGone ? [] : (content?.actions ?? []);
  const actions = isReadOnly
    ? allActions.filter(({ worksReadOnly }) => worksReadOnly)
    : allActions;
  const choiceId =
    content === undefined
      ? null
      : [
          item.itemId,
          content.version,
          ...actions.map(({ action }) => action),
        ].join();
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isReady =
    choiceId !== null && error === null && mayDecide(guard, choiceId);
  const version = content?.version ?? null;
  const [firstVersion, setFirstVersion] = React.useState(version);
  if (firstVersion === null && version !== null) setFirstVersion(version);
  const hasChanged = firstVersion !== null && version !== firstVersion;

  const store = useItemDraft(memory, item.itemId, EMPTY_DRAFT);
  const { read, write } = store;
  const isSettled =
    content !== undefined &&
    store.draft.unresolved !== null &&
    store.draft.unresolved.version !== content.version;
  React.useEffect(() => {
    if (isSettled) write({ ...EMPTY_DRAFT, text: read().text });
  }, [isSettled, read, write]);
  const draft = isSettled
    ? { ...EMPTY_DRAFT, text: store.draft.text }
    : store.draft;
  const { unresolved } = draft;
  const isBusy = draft.sending !== null;

  const wasBusy = React.useRef(isBusy);
  React.useLayoutEffect(() => {
    if (wasBusy.current && !isBusy) tellGuard("answered");
    wasBusy.current = isBusy;
  }, [isBusy, tellGuard]);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const press = usePressCheck(actions.length > 0 || unresolved !== null);
  const textId = React.useId();
  const readinessId = React.useId();

  async function send(unsent: UnsentAction) {
    if (read().sending !== null || !isReady) return;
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
      onNotDecided({ itemName: item.title, refusal: null });
      return;
    }
    const refusal = describeRefusal(result.status);
    write({ ...read(), sending: null, refusal });
    onNotDecided({ itemName: item.title, refusal });
    void refetch();
    onChanged();
  }

  function choose(
    event: { readonly detail: number },
    action: ItemAction,
    shown: ItemContent,
  ) {
    if (!press.isMeant(event)) return;
    const problem = findTextProblem(action, draft.text);
    press.setHint(problem);
    if (problem !== null) {
      textRef.current?.focus();
      return;
    }
    void send({
      action,
      body: buildItemActionBody(action, draft.text, {
        leaseToken: shown.leaseToken,
        isDeadlineOver: isDeadlineOver(shown, nowMs ?? Date.now()),
      }),
      key: crypto.randomUUID(),
      version: shown.version,
    });
  }

  if (content === undefined)
    return error === null ? (
      <p className="text-sm text-ink-secondary">Loading the details</p>
    ) : (
      <DetailFailure
        reason={
          hasAccess
            ? "Unable to read this now."
            : "You cannot read this any more, or it is gone."
        }
        onRetry={() => void refetch()}
      />
    );

  const canRenew =
    nowMs !== null &&
    isDeadlineOver(content, nowMs) &&
    actions.some(({ renewsDeadline }) => renewsDeadline);
  const canPress = !isBusy && isReady && unresolved === null;
  const readiness = isBusy
    ? "Your decision is on its way."
    : unresolved !== null
      ? "Send again first."
      : (press.hint ??
        (draft.refusal !== null
          ? "Not done. The reason is below."
          : isReady || error === null
            ? describeButtons(isReady)
            : "The buttons work after the next refresh."));
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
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
      {allActions.length === 0 ? <NoLongerWaits /> : null}
      {actions.length > 0 && item.isPeerGone ? (
        <p className="text-sm text-ink-secondary">
          {item.from.displayName} is not in this chat any more, so you have
          fewer choices.
        </p>
      ) : null}
      {isReadOnly && allActions.length > 0 ? (
        <p className="text-sm font-medium text-warning">
          {actions.length === 0
            ? "This Workspace is read-only now. You can act on this when it is not."
            : "This Workspace is read-only now, so you have fewer choices."}
        </p>
      ) : null}
      {canRenew ? (
        <p className="text-sm text-ink-secondary">
          The deadline is over. When you send it back, it gets 3 more days.
        </p>
      ) : null}
      {actions.length > 0 || draft.text !== "" ? (
        <div className="space-y-1">
          <Label htmlFor={textId}>
            {actions.length > 0 ? nameTextField(actions) : "Your text"}
          </Label>
          <Textarea
            ref={textRef}
            id={textId}
            value={draft.text}
            readOnly={actions.length === 0 || isBusy || unresolved !== null}
            onChange={(event) => {
              write({ ...read(), text: event.target.value });
              press.setHint(null);
            }}
          />
        </div>
      ) : null}
      <div ref={press.placeRef} className="space-y-4">
        {actions.length === 0 ? null : (
          <>
            <div className="flex flex-wrap gap-2">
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
                  disabled={!canPress}
                  onClick={(event) => choose(event, action, content)}
                >
                  {action.label}
                </Button>
              ))}
            </div>
            <p
              ref={press.readinessRef}
              id={readinessId}
              tabIndex={-1}
              aria-live="polite"
              data-testid="item-readiness"
              className="relative min-h-4 text-xs text-ink-secondary"
            >
              <span
                className={doButtonsShow(readiness) ? "sr-only" : undefined}
              >
                {readiness}
              </span>
            </p>
          </>
        )}
        <DecisionNotice
          isUnknown={unresolved !== null}
          refusal={draft.refusal}
          canSend={!isBusy && isReady}
          onSendAgain={(event) => {
            if (unresolved !== null && press.isMeant(event))
              void send(unresolved);
          }}
        >
          {hasChanged && actions.length > 0 ? (
            <Alert tone="info">
              <AlertDescription>
                This changed after you opened it. Read it again.
              </AlertDescription>
            </Alert>
          ) : null}
          {error === null ? null : (
            <RefreshFailure onRetry={() => void refetch()} />
          )}
        </DecisionNotice>
      </div>
      <KeysHint
        first={
          actions[0] === undefined || actions[0].action === "decline"
            ? null
            : actions[0].label
        }
        hasDecline={actions.some(({ action }) => action === "decline")}
      />
    </div>
  );
}
