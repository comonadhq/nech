import { Alert, Button, CompactButton, SidePane } from "@nech/ui";
import * as React from "react";
import {
  formatRuleSentence,
  needsApprovalImpactWarning,
  needsWorkspaceHoldConfirm,
  validateRuleForm,
  type VisibleRuleId,
} from "../../lib/rules-for-ai-model";
import { closeWithOnePress } from "../list-page/late-clicks";
import { RuleComparison, RuleQuestion } from "./rule-dialogs";
import { examples, RuleFields } from "./rule-fields";
import type { GovernanceData } from "./use-governance-data";

export function Retry({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: (press: React.MouseEvent) => void;
}) {
  return (
    <Alert
      tone="danger"
      live="polite"
      className="flex flex-wrap items-center gap-2"
    >
      {message}
      <Button size="lg" variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </Alert>
  );
}

export function RulePane({
  title,
  close,
  foot,
  children,
  heading,
}: {
  readonly title: string;
  readonly close: () => void;
  readonly foot?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly heading?: React.RefObject<HTMLHeadingElement | null>;
}) {
  const ref = React.useRef<HTMLHeadingElement>(null);
  const titleRef = heading ?? ref;
  React.useLayoutEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [titleRef]);
  return (
    <SidePane
      kind="Rules for AI"
      title={title}
      titleRef={titleRef}
      foot={foot}
      actions={
        <CompactButton
          variant="ghost"
          className="max-md:min-h-11 touch:min-h-11"
          onClick={(event) => closeWithOnePress(event, close)}
        >
          Back
        </CompactButton>
      }
    >
      <div className="mt-3 grid min-w-0 gap-4 text-sm [overflow-wrap:anywhere]">
        {children}
      </div>
    </SidePane>
  );
}

export function PolicyEditorCard({
  gov,
  field,
  name,
  people,
  close,
}: {
  readonly gov: GovernanceData;
  readonly field: VisibleRuleId;
  readonly name: string;
  readonly people: boolean;
  readonly close: () => void;
}) {
  const { state, guard, target } = gov;
  const [validation, validate] = React.useState(0);
  const [confirm, ask] = React.useState(false);
  const body = React.useRef<HTMLDivElement>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const error =
    state.kind === "editing"
      ? validateRuleForm(state, state.base)[field]
      : undefined;
  React.useLayoutEffect(() => {
    if (validation)
      body.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  }, [validation]);
  const sentence = formatRuleSentence(field, gov.form, gov.scope);
  const hold =
    state.kind === "editing" &&
    target &&
    needsWorkspaceHoldConfirm(target, state.base.rules, state.rules);
  const canSave = guard.canSave && !gov.busy;
  function save(press: React.MouseEvent) {
    if (!canSave) return;
    if (error) validate((n) => n + 1);
    else if (hold) ask(true);
    else void gov.save(press);
  }
  const foot =
    state.kind !== "viewing" ? (
      <Button
        size="lg"
        disabled={!canSave && !gov.busy}
        aria-disabled={!canSave}
        onClick={save}
      >
        {gov.busy ? "Saving" : "Save"}
      </Button>
    ) : null;
  return (
    <RulePane
      title={sentence.plain}
      close={close}
      foot={foot}
      heading={heading}
    >
      <p>
        Rules for <strong>{name}</strong>
      </p>
      {gov.notice ? <Alert live="polite">{gov.notice}</Alert> : null}
      {gov.whyClosed ? <Alert live="polite">{gov.whyClosed}</Alert> : null}
      {gov.problem ? <Retry message={gov.problem} onRetry={gov.retry} /> : null}
      <RuleComparison gov={gov} onApply={() => heading.current?.focus()} />
      <div ref={body} className="grid min-w-0 gap-3">
        <p className="text-ink-secondary">
          {sentence.isDefault ? "Default" : "Saved here"}{" "}
          <strong className="text-ink">
            {field === "maxHopDepth" && gov.form.rules.maxHopDepth === 0
              ? "0 automatic steps"
              : sentence.emphasis}
          </strong>
        </p>
        {sentence.detail ? <p>{sentence.detail.join(", ")}</p> : null}
        <RuleFields
          gov={gov}
          field={field}
          error={validation ? error : undefined}
          people={people}
        />
      </div>
      {state.kind !== "viewing" &&
      needsApprovalImpactWarning(state.base.rules, state.rules) ? (
        <Alert tone="warning">
          An AI may lose the right to use an approval it already has.
        </Alert>
      ) : null}
      <p>{examples[field]}</p>
      {state.kind !== "viewing" ? (
        <Button
          size="lg"
          variant="secondary"
          className="justify-self-start"
          disabled={!guard.canDiscard}
          onClick={(press) =>
            closeWithOnePress(press, () => {
              gov.discard();
              close();
            })
          }
        >
          Discard
        </Button>
      ) : null}
      {confirm && hold && canSave ? (
        <RuleQuestion
          holdFor={name}
          onCancel={() => ask(false)}
          onConfirm={(press) => {
            ask(false);
            void gov.save(press);
          }}
        />
      ) : null}
    </RulePane>
  );
}
