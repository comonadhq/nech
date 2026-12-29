import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
} from "@nech/ui";
import * as React from "react";
import { describePolicyConflict } from "../../lib/rules-for-ai-model";
import { closeWithOnePress } from "../list-page/late-clicks";
import type { GovernanceData } from "./use-governance-data";

export function RuleQuestion({
  holdFor,
  onCancel,
  onConfirm,
}: {
  readonly holdFor?: string;
  readonly onCancel: () => void;
  readonly onConfirm: (press: React.MouseEvent) => void;
}) {
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent className="[overflow-wrap:anywhere]">
        <AlertDialogTitle>
          {holdFor ? `Hold wake-ups for ${holdFor}?` : "Discard your changes?"}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {holdFor
            ? "New wake-ups will wait. People will miss email and Telegram notices during the hold. Nech won't send those notices later."
            : "Your changes to this rule are only in this tab. If you leave, you will lose them."}
        </AlertDialogDescription>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button size="lg" variant="secondary" onClick={onCancel}>
            {holdFor ? "Cancel" : "Continue editing"}
          </Button>
          <Button
            size="lg"
            variant="danger"
            onClick={(event) =>
              closeWithOnePress(event, () => onConfirm(event))
            }
          >
            {holdFor ? "Hold wake-ups" : "Discard changes"}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function focusQuestion(node: HTMLParagraphElement | null) {
  node?.focus({ preventScroll: true });
  node?.scrollIntoView({ block: "center" });
}
export function RuleComparison({
  gov,
  onApply,
}: {
  readonly gov: GovernanceData;
  readonly onApply: () => void;
}) {
  const { state, guard } = gov;
  if (state.kind !== "conflict") return null;
  const { questions, draft } = describePolicyConflict(state);
  return (
    <div className="grid gap-3 rounded-lg border border-edge bg-surface-subtle p-3">
      <p tabIndex={-1} ref={focusQuestion}>
        Somebody saved version {state.newest.version} of these rules.{" "}
        {questions.length
          ? "For each rule, select “Keep” for the saved value or “Use” for yours. Apply your choices to review the draft before saving."
          : "Reload to add your changes to that version. You can review the draft before you save."}
      </p>
      {questions.map(({ field, title, savedLabel, mineLabel }) => (
        <fieldset key={field} className="grid min-w-0 gap-2">
          <legend className="mb-2 font-semibold">{title}</legend>
          {(["saved", "mine"] as const).map((choice) => {
            const selected = state.choices[field] === choice;
            return (
              <Button
                key={choice}
                variant={selected ? "primary" : "secondary"}
                aria-pressed={selected}
                className="h-auto min-h-11 whitespace-normal [overflow-wrap:anywhere]"
                disabled={!guard.canReload}
                onClick={(press) =>
                  closeWithOnePress(press, () =>
                    gov.setDraft({
                      ...state,
                      choices: { ...state.choices, [field]: choice },
                    }),
                  )
                }
              >
                {choice === "mine" ? "Use " + mineLabel : "Keep " + savedLabel}
              </Button>
            );
          })}
        </fieldset>
      ))}
      <Button
        size="lg"
        disabled={!guard.canReload || !draft}
        onClick={(event) =>
          closeWithOnePress(event, () => {
            if (draft) {
              gov.apply(draft);
              onApply();
            }
          })
        }
      >
        {questions.length ? "Apply choices" : "Reload"}
      </Button>
    </div>
  );
}
