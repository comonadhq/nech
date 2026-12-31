"use client";

import {
  Alert,
  AlertDescription,
  Button,
  CompactButton,
  Label,
  Textarea,
} from "@nech/ui";
import * as React from "react";
import {
  describeButtons,
  doButtonsShow,
  mayDecide,
} from "../../lib/decision-guard";
import { showStoredText } from "../../lib/approval-text";
import type { NotDecided } from "../../lib/decision-news";
import { describeRefusal, findTextProblem } from "../../lib/item-actions";
import type { ItemDraft, UnsentAction } from "../../lib/item-draft";
import type { ItemMemory } from "../../lib/item-memory";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import {
  buildWorkActionBody,
  findFirstField,
  type WorkAction,
} from "../../lib/work-actions";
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
  refused: null,
};

function useText(memory: ItemMemory<string>, key: string) {
  const { draft, write } = useItemDraft(memory, key, "");
  return { text: draft, write };
}

export type ChosenAction = WorkActionId | null | "usual";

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
  const [seen, setSeen] = React.useState(version);
  const [isOwnChange, setIsOwnChange] = React.useState(false);
  const isOther = seen !== version;
  if (isOther && isOwnChange) {
    setSeen(version);
    setIsOwnChange(false);
  }
  return {
    hasChanged: isOther && !isOwnChange,
    expectOwnChange: () => setIsOwnChange(true),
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
  wait,
  editHeld,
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
  readonly wait: string | null;
  readonly editHeld: boolean;
  readonly actions: readonly WorkAction[];
  readonly chosen: ChosenAction;
  readonly version: string;
  readonly leaseToken: number | null;
  readonly isDeadlineOver: boolean;
  readonly isFresh: boolean;
  readonly workspaceSlug: string;
  readonly store: DecisionStore;
  readonly onChoose: (action: ChosenAction) => void;
  readonly onDone: (text: string) => void;
  readonly onNotDecided: (news: NotDecided) => void;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element | null {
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
  const { sending, unresolved, refused } = isSettled ? EMPTY_DRAFT : kept;
  const find = (wanted: string | null | undefined) =>
    actions.find(({ action }) => action === wanted) ?? null;
  const findWithText = (wanted: string | undefined) => {
    const action = find(wanted);
    return action?.fieldLabel === null ? null : action;
  };
  const usual = findWithText(refused?.action.action) ?? findFirstField(actions);
  const active =
    findWithText((sending ?? unresolved)?.action.action) ??
    (chosen === null ? null : (find(chosen) ?? usual));
  const choiceId = [
    item.itemId,
    version,
    active?.action,
    ...actions.map(({ action }) => action),
  ].join();
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isReady = isFresh && mayDecide(guard, choiceId);
  const isBusy = sending !== null;
  const wasBusy = React.useRef(isBusy);
  React.useLayoutEffect(() => {
    if (wasBusy.current && !isBusy) tellGuard("answered");
    wasBusy.current = isBusy;
  }, [isBusy, tellGuard]);

  const { text, write: writeText } = useText(
    store.replies,
    textKeyOf(item.itemId, active?.action ?? ""),
  );
  const textLeft = useTextLeft(store.replies, item.itemId, actions.length > 0);
  const { hasChanged, expectOwnChange } = useHasChanged(version);
  const press = usePressCheck(actions.length > 0 || unresolved !== null);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const textId = React.useId();
  const readinessId = React.useId();
  const waitId = React.useId();
  const blocked = ({ action }: WorkAction) =>
    wait !== null && (action === "accept" || action === "claim");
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
    refused === null &&
    textLeft === ""
  )
    return null;

  const itemName = showStoredText(item.title);
  async function send(unsent: UnsentAction) {
    if (read().sending !== null || !isReady) return;
    write({ ...EMPTY_DRAFT, sending: unsent });
    const result = await sendAction(workspaceSlug, item, unsent);
    tellGuard("answered");
    if (result.ok) {
      if (unsent.action.action !== "renew_lease") expectOwnChange();
      write(EMPTY_DRAFT);
      store.replies.forget(textKeyOf(item.itemId, unsent.action.action));
      onChoose("usual");
      onDone(`${unsent.action.done}. ${itemName}`);
    } else if (isAmbiguousSubmissionStatus(result.status)) {
      write({ ...EMPTY_DRAFT, unresolved: unsent });
      onNotDecided({ itemName, refusal: null });
    } else {
      const reason = describeRefusal(result.status);
      write({ ...EMPTY_DRAFT, refused: { action: unsent.action, reason } });
      onNotDecided({ itemName, refusal: reason });
    }
    await onChanged();
  }

  function choose(event: { readonly detail: number }, action: WorkAction) {
    if (!press.isMeant(event)) return;
    const hasField = action.fieldLabel !== null;
    if (hasField && action !== active) {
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
      ? `First send "${unresolved.action.label}" again.`
      : (press.hint ??
        (refused !== null
          ? "Not done. The reason is below."
          : isFresh
            ? describeButtons(isReady)
            : "The buttons work after the next refresh."));
  const isForReaderOnly = doButtonsShow(words);
  const activeLabel = active?.fieldLabel ?? null;
  const field =
    textLeft !== ""
      ? { label: "Your text, to copy", text: textLeft }
      : activeLabel === null
        ? null
        : { label: activeLabel, text };

  return (
    <div className="min-w-0 basis-full">
      <div className="relative flex flex-col gap-2">
        {buttons.some(blocked) ? (
          <p id={waitId} className="text-sm text-ink-secondary">
            {wait}
          </p>
        ) : null}
        {editHeld && active?.action === "provide_input" ? (
          <p className="text-sm text-ink-secondary">
            Someone edited the message for this task. Check the change before
            you answer.
          </p>
        ) : null}
        {field === null ? null : (
          <div className="space-y-1">
            <Label htmlFor={textId}>{field.label}</Label>
            <Textarea
              ref={textRef}
              id={textId}
              rows={2}
              value={field.text}
              readOnly={isBusy || unresolved !== null || textLeft !== ""}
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
                aria-describedby={blocked(action) ? waitId : readinessId}
                data-decision={
                  action.action === "decline"
                    ? "decline"
                    : index === 0
                      ? "approve"
                      : undefined
                }
                disabled={!canPress || blocked(action)}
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
                disabled={isBusy || unresolved !== null}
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
            refusal={refused?.reason ?? null}
            canSend={isReady && !isBusy}
            onSendAgain={(event) => {
              if (unresolved !== null && press.isMeant(event))
                void send(unresolved);
            }}
          >
            {hasChanged && !isBusy && actions.length > 0 ? (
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
                  <CompactButton
                    variant="secondary"
                    size="form"
                    onClick={() => void onChanged()}
                  >
                    Try again
                  </CompactButton>
                </AlertDescription>
              </Alert>
            )}
          </DecisionNotice>
        </div>
      </div>
    </div>
  );
}
