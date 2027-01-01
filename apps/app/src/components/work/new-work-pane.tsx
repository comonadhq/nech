"use client";

import { Alert, AlertDescription, Button, useShortcut } from "@nech/ui";
import * as React from "react";
import { hasOpenPopup } from "../../lib/focus-place";
import {
  describeNextStep,
  keepTrueProblems,
  type FieldProblem,
} from "../../lib/new-work";
import { DecisionNotice } from "../decision-notice";
import { closeWithOnePress } from "../list-page/late-clicks";
import { PaneFrame } from "../list-page/pane-frame";
import { usePressCheck } from "../use-press-check";
import type { NewWork } from "./use-new-work";

const BUTTON_CLASS = "h-auto min-h-10 whitespace-normal";
const FIELDS = "input:not([type=hidden]), textarea, [role=combobox]";

function focusField(form: HTMLFormElement | null, name: string): void {
  form?.querySelector<HTMLElement>(`[name="${CSS.escape(name)}"]`)?.focus();
}

function comesFromField({
  detail,
  currentTarget,
}: React.MouseEvent<HTMLElement>): boolean {
  return detail === 0 && document.activeElement !== currentTarget;
}

export function NewWorkPane<Field extends string>({
  kind,
  icon,
  question,
  sendLabel,
  work,
  findProblems,
  onSend,
  onClose,
  children,
}: {
  readonly kind: string;
  readonly icon: React.ReactElement;
  readonly question: string;
  readonly sendLabel: string;
  readonly work: Pick<
    NewWork<unknown>,
    "isBusy" | "isUnknown" | "refusal" | "sendAgain" | "discard"
  >;
  readonly findProblems: () => readonly FieldProblem<Field>[];
  readonly onSend: () => void;
  readonly onClose: () => void;
  readonly children: (
    problemOf: (field: Field) => string | null,
    problemField: Field | null,
  ) => React.ReactNode;
}): React.JSX.Element {
  const formId = React.useId();
  const readinessId = React.useId();
  const formRef = React.useRef<HTMLFormElement>(null);
  const press = usePressCheck(true);
  const [shown, setShown] = React.useState<readonly FieldProblem<Field>[]>([]);
  const problems = keepTrueProblems(shown, findProblems);
  if (problems.length < shown.length) setShown(problems);
  const [problem] = problems;
  React.useEffect(() => {
    const pane = formRef.current?.closest("[data-slot=side-pane]");
    if (pane?.contains(document.activeElement)) return;
    const fields = [
      ...(formRef.current?.querySelectorAll<HTMLInputElement>(FIELDS) ?? []),
    ];
    (fields.find(({ value }) => value === "") ?? fields[0])?.focus();
  }, []);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (work.isBusy || work.isUnknown) return;
    const [first] = findProblems();
    setShown(first === undefined ? [] : [first]);
    if (first === undefined) onSend();
    else requestAnimationFrame(() => focusField(formRef.current, first.field));
  }

  const hasNoPopup = () => !hasOpenPopup();
  useShortcut("escape", onClose, { allowInInput: true, when: hasNoPopup });
  useShortcut("mod+enter", () => formRef.current?.requestSubmit(), {
    when: hasNoPopup,
  });

  const words = work.isBusy
    ? "This is on its way."
    : work.isUnknown
      ? "Send again first."
      : (press.hint ?? describeNextStep(problems));
  return (
    <PaneFrame
      kind={kind}
      mark={icon}
      title={question}
      headingRef={null}
      chatHref={null}
      onClose={onClose}
      foot={
        <div className="min-w-0 basis-full">
          <div className="flex flex-col gap-2">
            <p
              ref={press.readinessRef}
              id={readinessId}
              tabIndex={-1}
              aria-live="polite"
              data-testid="work-readiness"
              className="text-xs text-ink-secondary empty:sr-only [overflow-wrap:anywhere]"
            >
              {words}
            </p>
            <div ref={press.placeRef} className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  form={formId}
                  size="lg"
                  className={BUTTON_CLASS}
                  aria-describedby={readinessId}
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                  disabled={work.isBusy || work.isUnknown}
                  onClick={(event) => {
                    if (comesFromField(event) || !press.isMeant(event))
                      event.preventDefault();
                  }}
                >
                  {sendLabel}
                </Button>
                <Button
                  type="button"
                  size="lg"
                  variant="ghost"
                  className={BUTTON_CLASS}
                  disabled={work.isBusy}
                  onClick={(event) => {
                    if (press.isMeant(event))
                      closeWithOnePress(event, work.discard);
                  }}
                >
                  Discard
                </Button>
              </div>
              <DecisionNotice
                isUnknown={work.isUnknown}
                refusal={work.refusal}
                canSend={!work.isBusy}
                onSendAgain={(event) => {
                  if (press.isMeant(event)) work.sendAgain();
                }}
              >
                {work.isUnknown && work.refusal !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>{work.refusal}</AlertDescription>
                  </Alert>
                ) : null}
              </DecisionNotice>
            </div>
          </div>
        </div>
      }
    >
      <form
        ref={formRef}
        id={formId}
        method="post"
        noValidate
        data-testid="new-work"
        className="mt-4 grid gap-4 text-sm text-ink"
        onSubmit={submit}
      >
        {children(
          (field) => (problem?.field === field ? problem.text : null),
          problem?.field ?? null,
        )}
      </form>
    </PaneFrame>
  );
}
