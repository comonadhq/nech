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
import { Choice, TextField } from "../workspace-chrome";
import type { GovernanceEditGuardState } from "./governance-view-model";

export interface PolicyEditorCardProps {
  readonly version: number;
  readonly state: PolicyDraftState;
  readonly setDraft: (next: PolicyDraftState) => void;
  readonly busy: boolean;
  readonly guard: GovernanceEditGuardState;
  readonly onEdit: () => void;
  readonly onUpdateRules: (rules: PolicyLayerRulesDto) => void;
  readonly onSave: () => Promise<void>;
  readonly onReloadConflict: () => void;
  readonly onDiscard: () => void;
}

export function PolicyEditorCard({
  version,
  state,
  setDraft,
  busy,
  guard,
  onEdit,
  onUpdateRules,
  onSave,
  onReloadConflict,
  onDiscard,
}: PolicyEditorCardProps): React.JSX.Element {
  const quiet =
    state.kind !== "viewing" && state.quiet.kind === "window"
      ? state.quiet
      : null;

  return (
    <Card className="space-y-4 p-5">
      <h2 className="text-lg font-semibold">Policy · Version {version}</h2>
      {state.kind === "viewing" ? (
        <Button onClick={onEdit}>Edit policy</Button>
      ) : (
        <>
          {state.kind === "conflict" ? (
            <Alert>
              <AlertDescription>
                Conflict. Server version {state.serverVersion}.{" "}
                <Button disabled={!guard.canReload} onClick={onReloadConflict}>
                  Reload
                </Button>
              </AlertDescription>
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
            <Button disabled={!guard.canSave} onClick={() => void onSave()}>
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
