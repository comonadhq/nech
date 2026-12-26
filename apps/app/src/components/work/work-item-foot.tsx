"use client";

import { Alert, AlertDescription, Button, Label, Textarea } from "@nech/ui";
import * as React from "react";
import {
  describeButtons,
  doButtonsShow,
  mayDecide,
} from "../../lib/decision-guard";
import type { NotDecided } from "../../lib/decision-news";
import { describeRefusal, findTextProblem } from "../../lib/item-actions";
import type { ItemDraft, UnsentAction } from "../../lib/item-draft";
import type { ItemMemory } from "../../lib/item-memory";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { buildWorkActionBody, type WorkAction } from "../../lib/work-actions";
import type { WorkActionId, WorkRowDto } from "../../lib/work-words";
import { DecisionNotice } from "../decision-notice";
import type { DecisionStore } from "../home/decision-store";
import { submitHandoffTransition } from "../handoffs/handoffs-api";
import { submitRequestTransition } from "../requests/requests-api";
import { useDecisionGuard } from "../use-decision-guard";
import { useItemDraft } from "../use-item-draft";
import { usePressCheck } from "../use-press-check";

const BUTTON_CLASS =
  "h-auto min-h-10 whitespace-normal [overflow-wrap:anywhere]";
const EMPTY_DRAFT: ItemDraft = {
  sending: null,
  unresolved: null,
  refusal: null,
};

function useText(memory: ItemMemory<string>, key: string) {
  const { draft, write, forget } = useItemDraft(memory, key, "");
  return { text: draft, write, forget };
}

const textKeyOf = (itemId: string, action: string): string =>
  `work ${itemId} ${action}`;

function useTextLeft(
  memory: ItemMemory<string>,
  itemId: string,
  hasActions: boolean,
): string {
  const readLeft = () =>
    hasActions
      ? ""
      : memory
          .entries()
          .filter(([key]) => key.startsWith(textKeyOf(itemId, "")))
          .map(([, text]) => text.trim())
          .filter((text) => text !== "")
          .join("\n\n");
  return React.useSyncExternalStore(memory.subscribe, readLeft, readLeft);
}

function useHasChanged(version: string) {
  const [seen, setSeen] = React.useState<string | null>(version);
  if (seen === null) setSeen(version);
  return {
    hasChanged: seen !== null && seen !== version,
    expectOwnChange: () => setSeen(null),
  };
}

function sendAction(
  workspaceSlug: string,
  { kind, itemId }: Pick<WorkRowDto, "kind" | "itemId">,
  { action, body, key }: UnsentAction,
) {
  const common = {
    workspaceSlug,
    action: action.action,
    idempotencyKey: key,
    extra: body,
  };
  return kind === "request"
    ? submitRequestTransition({ ...common, requestId: itemId })
    : submitHandoffTransition({ ...common, handoffId: itemId });
}

export function WorkItemFoot({
  item,
  actions,
  chosen,
  version,
  leaseToken,
  isDeadlineOver,
  isFresh,
  workspaceSlug,
  store,
  onChoose,
  onDone,
  onNotDecided,
  onChanged,
}: {
  readonly item: Pick<WorkRowDto, "kind" | "itemId" | "title">;
  readonly actions: readonly WorkAction[];
  readonly chosen: WorkActionId | null;
  readonly version: string;
  readonly leaseToken: number | null;
  readonly isDeadlineOver: boolean;
  readonly isFresh: boolean;
  readonly workspaceSlug: string;
  readonly store: DecisionStore;
  readonly onChoose: (action: WorkActionId | null) => void;
  readonly onDone: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element | null {
  const choiceId = [
    item.itemId,
    version,
    chosen,
    ...actions.map(({ action }) => action),
  ].join();
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isReady = isFresh && mayDecide(guard, choiceId);
  const {
    draft: kept,
    read,
    write,
  } = useItemDraft(store.items, item.itemId, EMPTY_DRAFT);
  const isSettled =
    kept.unresolved !== null && kept.unresolved.version !== version;
  React.useEffect(() => {
    if (isSettled) write(EMPTY_DRAFT);
  }, [isSettled, write]);
  const { sending, unresolved, refusal } = isSettled ? EMPTY_DRAFT : kept;
  const isBusy = sending !== null;
  const wasBusy = React.useRef(isBusy);
  React.useLayoutEffect(() => {
    if (wasBusy.current && !isBusy) tellGuard("answered");
    wasBusy.current = isBusy;
  }, [isBusy, tellGuard]);

  const active = actions.find(({ action }) => action === chosen) ?? null;
  const {
    text,
    write: writeText,
    forget,
  } = useText(store.replies, textKeyOf(item.itemId, active?.action ?? ""));
  const textLeft = useTextLeft(store.replies, item.itemId, actions.length > 0);
  const { hasChanged, expectOwnChange } = useHasChanged(version);
  const press = usePressCheck(actions.length > 0 || unresolved !== null);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const textId = React.useId();
  const readinessId = React.useId();
  const buttons =
    active === null
      ? actions.filter(({ place }) => place !== "menu")
      : [
          active,
          ...(active.place === "main"
            ? actions.filter(
                ({ action, place }) =>
                  place === "second" && action !== active.action,
              )
            : []),
        ];
  if (
    buttons.length === 0 &&
    unresolved === null &&
    refusal === null &&
    textLeft === ""
  )
    return null;

  async function send(unsent: UnsentAction) {
    if (read().sending !== null || !isReady) return;
    write({ ...EMPTY_DRAFT, sending: unsent });
    const result = await sendAction(workspaceSlug, item, unsent);
    tellGuard("answered");
    if (result.ok) {
      expectOwnChange();
      write(EMPTY_DRAFT);
      forget();
      onChoose(null);
      onDone(`${unsent.action.done}. ${item.title}`);
    } else if (isAmbiguousSubmissionStatus(result.status)) {
      write({ ...EMPTY_DRAFT, unresolved: unsent });
      onNotDecided({ itemName: item.title, refusal: null });
    } else {
      const reason = describeRefusal(result.status);
      write({ ...EMPTY_DRAFT, refusal: reason });
      onNotDecided({ itemName: item.title, refusal: reason });
    }
    await onChanged();
  }

  function choose(event: { readonly detail: number }, action: WorkAction) {
    if (!press.isMeant(event)) return;
    const hasField = action.fieldLabel !== null;
    if (hasField && action.action !== chosen) {
      onChoose(action.action);
      requestAnimationFrame(() => textRef.current?.focus());
      return;
    }
    const sent = hasField ? text : "";
    const problem = findTextProblem(action, sent);
    press.setHint(problem);
    if (problem !== null) {
      textRef.current?.focus();
      return;
    }
    void send({
      action,
      body: buildWorkActionBody(action, sent, { leaseToken, isDeadlineOver }),
      key: crypto.randomUUID(),
      version,
    });
  }

  const canPress = isReady && !isBusy && unresolved === null;
  const words = isBusy
    ? "This is on its way."
    : unresolved !== null
      ? "Send again first."
      : (press.hint ??
        (refusal !== null
          ? "Not done. The reason is below."
          : isFresh
            ? describeButtons(isReady)
            : "The buttons work after the next refresh."));
  const isForReaderOnly = doButtonsShow(words);

  return (
    <div className="min-w-0 basis-full py-2">
      <div className="relative flex flex-col gap-2">
        {textLeft === "" ? null : (
          <div className="space-y-1">
            <Label htmlFor={textId}>Your text, to copy</Label>
            <Textarea
              id={textId}
              rows={2}
              value={textLeft}
              readOnly
              className="field-sizing-content max-h-60 min-h-16"
            />
          </div>
        )}
        {active === null || active.fieldLabel === null ? null : (
          <div className="space-y-1">
            <Label htmlFor={textId}>{active.fieldLabel}</Label>
            <Textarea
              ref={textRef}
              id={textId}
              rows={2}
              value={text}
              readOnly={isBusy || unresolved !== null}
              className="field-sizing-content max-h-60 min-h-16"
              onChange={(event) => {
                writeText(event.target.value);
                press.setHint(null);
              }}
            />
          </div>
        )}
        <p
          ref={press.readinessRef}
          id={readinessId}
          tabIndex={-1}
          aria-live="polite"
          data-testid="work-readiness"
          className={
            isForReaderOnly
              ? "sr-only"
              : "text-xs text-ink-secondary [overflow-wrap:anywhere]"
          }
        >
          {words}
        </p>
        <div ref={press.placeRef} className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {buttons.map((action, index) => (
              <Button
                key={action.action}
                size="lg"
                variant={index === 0 ? "primary" : "secondary"}
                className={BUTTON_CLASS}
                aria-describedby={readinessId}
                data-decision={
                  action.action === "decline"
                    ? "decline"
                    : index === 0
                      ? "approve"
                      : undefined
                }
                disabled={!canPress}
                onClick={(event) => choose(event, action)}
              >
                {action.label}
              </Button>
            ))}
            {active === null || active.place === "main" ? null : (
              <Button
                size="lg"
                variant="ghost"
                className={BUTTON_CLASS}
                disabled={isBusy}
                onClick={() => {
                  press.setHint(null);
                  onChoose(null);
                }}
              >
                Go back
              </Button>
            )}
          </div>
          <DecisionNotice
            isUnknown={unresolved !== null}
            refusal={refusal}
            canSend={isReady && !isBusy}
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
            {isFresh ? null : (
              <Alert tone="warning">
                <AlertDescription>
                  Unable to refresh.{" "}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void onChanged()}
                  >
                    Try again
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </DecisionNotice>
        </div>
      </div>
    </div>
  );
}
