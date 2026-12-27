"use client";

import type { PolicyLayerRulesDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  Checkbox,
  Label,
} from "@nech/ui";
import type * as React from "react";
import type { PolicyDraftState } from "../../lib/governance-model";
import { mergePolicyDraft } from "../../lib/policy-merge";
import { closeWithOnePress } from "../list-page/late-clicks";
import { Choice, TextField } from "../workspace-chrome";
import type { GovernanceEditGuardState } from "./governance-view-model";

export interface PolicyEditorCardProps {
  readonly targetName: string;
  readonly whyClosed: string | null;
  readonly state: PolicyDraftState;
  readonly setDraft: (next: PolicyDraftState) => void;
  readonly busy: boolean;
  readonly guard: GovernanceEditGuardState;
  readonly onEdit: () => void;
  readonly onUpdateRules: (rules: PolicyLayerRulesDto) => void;
  readonly onSave: (press: React.MouseEvent) => Promise<void>;
  readonly onDiscard: () => void;
}

function focusConflict(message: HTMLParagraphElement | null) {
  message?.focus({ preventScroll: true });
  message?.scrollIntoView({ block: "center" });
}

export function PolicyEditorCard({
  targetName,
  whyClosed,
  state,
  setDraft,
  busy,
  guard,
  onEdit,
  onUpdateRules,
  onSave,
  onDiscard,
}: PolicyEditorCardProps): React.JSX.Element {
  const { version } = state.kind === "viewing" ? state.saved : state.base;
  const review = state.kind === "conflict" ? mergePolicyDraft(state) : null;
  const quiet =
    state.kind !== "viewing" && state.quiet.kind === "window"
      ? state.quiet
      : null;

  return (
    <Card className="space-y-4 p-5">
      <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">
        Policy for {targetName} · Version {version}
      </h2>
      {state.kind === "viewing" ? (
        <Button onClick={onEdit}>Edit policy</Button>
      ) : (
        <>
          {whyClosed === null ? null : (
            <Alert>
              <AlertDescription>{whyClosed}</AlertDescription>
            </Alert>
          )}
          {state.kind === "conflict" && review ? (
            <Alert className="space-y-3">
              <p tabIndex={-1} ref={focusConflict}>
                Somebody saved version {state.newest.version} of these rules.{" "}
                {review.questions.length
                  ? "For each rule, select “Keep” for the saved value or “Use” for yours. Apply your choices to review the draft before saving."
                  : "Reload to add your changes to that version. You can review the draft before you save."}
              </p>
              {review.questions.map(({ field, mine, now }) => (
                <fieldset key={field} className="min-w-0 space-y-1">
                  <legend className="font-semibold">{field}</legend>
                  <div className="flex flex-wrap gap-2">
                    {(["saved", "mine"] as const).map((choice) => (
                      <Button
                        key={choice}
                        variant={
                          state.choices[field] === choice
                            ? "primary"
                            : "secondary"
                        }
                        className="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
                        disabled={!guard.canReload}
                        aria-pressed={state.choices[field] === choice}
                        onClick={() =>
                          setDraft({
                            ...state,
                            choices: { ...state.choices, [field]: choice },
                          })
                        }
                      >
                        {choice === "mine" ? `Use ${mine}` : `Keep ${now}`}
                      </Button>
                    ))}
                  </div>
                </fieldset>
              ))}
              <Button
                disabled={!guard.canReload || !review.draft}
                onClick={(press) =>
                  closeWithOnePress(press, () => {
                    if (review.draft) setDraft(review.draft);
                  })
                }
              >
                {review.questions.length ? "Apply choices" : "Reload"}
              </Button>
            </Alert>
          ) : null}
          <fieldset disabled={guard.fieldsetDisabled} className="space-y-4">
            <Choice
              label="Wake mode"
              value={state.rules.wakeMode ?? "inherit"}
              options={[
                "inherit",
                "manual",
                "mentions_and_requests",
                "all_messages",
              ]}
              onChange={(v) => {
                if (
                  v === "manual" ||
                  v === "mentions_and_requests" ||
                  v === "all_messages"
                ) {
                  onUpdateRules({ wakeMode: v });
                } else {
                  const { wakeMode: _, ...rules } = state.rules;
                  setDraft({ ...state, rules });
                }
              }}
            />
            <div className="flex gap-2">
              <Checkbox
                id="paused"
                checked={state.rules.paused ?? false}
                onCheckedChange={(v) => onUpdateRules({ paused: v === true })}
              />
              <Label htmlFor="paused">Paused</Label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  "maxHopDepth",
                  "maxWorkflowMessages",
                  "burstPerMinute",
                  "wakeRatePerMinute",
                  "maxApprovalTtlSeconds",
                ] as const
              ).map((k) => (
                <TextField
                  key={k}
                  label={k}
                  value={String(state.rules[k] ?? "")}
                  onChange={(v) => {
                    if (/^\d+$/.test(v)) {
                      onUpdateRules({ [k]: Number(v) });
                    } else if (!v) {
                      const { [k]: _, ...rules } = state.rules;
                      setDraft({ ...state, rules });
                    }
                  }}
                />
              ))}
              {(["blockedActions", "approvalRequiredActions"] as const).map(
                (k) => (
                  <TextField
                    key={k}
                    label={k}
                    value={state.rules[k]?.join(",") ?? ""}
                    onChange={(v) =>
                      onUpdateRules({ [k]: v ? v.split(",") : [] })
                    }
                  />
                ),
              )}
              {(["start", "end"] as const).map((k) => (
                <TextField
                  key={k}
                  label={"Quiet " + k + " (UTC HH:MM)"}
                  value={quiet?.[k] ?? ""}
                  onChange={(v) => {
                    const next = {
                      start: quiet?.start ?? "",
                      end: quiet?.end ?? "",
                      [k]: v,
                    };
                    setDraft({
                      ...state,
                      quiet:
                        next.start || next.end
                          ? { kind: "window", ...next }
                          : { kind: "none" },
                    });
                  }}
                />
              ))}
            </div>
            <Button disabled={!guard.canSave} onClick={onSave}>
              Save
            </Button>
          </fieldset>
          <Button
            variant="secondary"
            disabled={busy || !guard.canDiscard}
            onClick={onDiscard}
          >
            Discard
          </Button>
        </>
      )}
    </Card>
  );
}
