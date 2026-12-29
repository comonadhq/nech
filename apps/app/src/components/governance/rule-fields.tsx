import { Button, Checkbox, Input, Label, Textarea } from "@nech/ui";
import * as React from "react";
import { parseUtcClock, type PolicyForm } from "../../lib/governance-model";
import {
  RULE_LIMITS,
  formatApprovalDuration,
  isOvernightQuietWindow,
  parseBlockedActionsInput,
  type VisibleRuleId,
} from "../../lib/rules-for-ai-model";
import { Choice } from "../workspace-chrome";
import type { GovernanceData } from "./use-governance-data";

export const examples: Record<VisibleRuleId, string> = {
  wakeMode:
    "Mentions and requests include direct messages, replies to the AI, replies in a thread it started and work that involves it. A sender never wakes itself.",
  paused:
    "An AI already at work can still send messages. If you resume wake-ups, other limits still apply.",
  quiet:
    "An invoice that arrives at night appears in the chat at once. The AI waits until quiet hours end. Email and Telegram notices can wait too. They expire after 24 hours.",
  maxHopDepth:
    "An AI asks for an invoice. A second AI replies with it. The first AI asks for approval. That takes three automatic steps. At zero, people can still write.",
  maxWorkflowMessages:
    "An automatic update on an invoice can count as a message without adding a step to the chain.",
  burstPerMinute:
    "This counts new starts by one sender in one chat. Replies to an earlier message use the other limits.",
  wakeRatePerMinute:
    "This counts wake-ups across all chats for one connection. Extra wake-ups wait.",
  maxApprovalTtlSeconds:
    "The system caps approvals at 7 days. Without a duration, an approval expires after 24 hours or the applicable limit, whichever comes first. A new limit of one hour can stop an AI using a two-hour approval.",
  blockedActions:
    "Enter up to 32 action names, one per line or separated by commas. Blocking an action prevents approval through Nech. Other services may still allow it.",
};
const numeric = {
  maxHopDepth: "Automatic steps",
  maxWorkflowMessages: "Automatic messages per task",
  burstPerMinute: "Starts per minute in one chat",
  wakeRatePerMinute: "Wake-ups per minute per connection",
  maxApprovalTtlSeconds: "Approval time in seconds",
};

export function RuleFields({
  field,
  gov,
  error,
  people,
}: {
  readonly field: VisibleRuleId;
  readonly gov: GovernanceData;
  readonly error: string | undefined;
  readonly people: boolean;
}) {
  const id = React.useId();
  const { state, guard, busy } = gov;
  if (state.kind === "viewing") return null;
  const { rules, quiet } = state;
  function update(form: Partial<PolicyForm>, raw: string | null = null) {
    if (state.kind !== "editing" || guard.fieldsetDisabled) return;
    gov.edit({ ...state, ...form }, raw);
  }
  function remove(key: keyof typeof rules) {
    const { [key]: _, ...rest } = rules;
    update({ rules: rest });
  }
  const props = {
    className: "max-md:min-h-11 touch:min-h-11",
    id,
    readOnly: busy,
    "aria-invalid": Boolean(error),
    "aria-describedby": error ? id + "-error" : undefined,
  };
  const off = guard.fieldsetDisabled;
  const clear = {
    variant: "secondary" as const,
    size: "lg" as const,
    disabled: off,
  };
  const window = quiet.kind === "window" ? quiet : { start: "", end: "" };
  function control() {
    switch (field) {
      case "wakeMode":
        return (
          <>
            <Choice
              label="What can wake an AI?"
              disabled={off}
              value={rules.wakeMode ?? "default"}
              options={[
                {
                  id: "default",
                  label:
                    gov.scope === "workspace"
                      ? "Use default"
                      : "Clear this rule",
                },
                { id: "manual", label: "Nothing" },
                { id: "mentions_and_requests", label: "Mentions and requests" },
                { id: "all_messages", label: "Each message" },
              ]}
              onChange={(wakeMode) => {
                if (wakeMode === "default") remove("wakeMode");
                else if (
                  wakeMode === "manual" ||
                  wakeMode === "mentions_and_requests" ||
                  wakeMode === "all_messages"
                )
                  update({ rules: { ...rules, wakeMode } });
              }}
            />
            {people && rules.wakeMode === "manual" ? (
              <p>
                Nech will skip email and Telegram notices too. They won't arrive
                later.
              </p>
            ) : null}
          </>
        );
      case "paused": {
        const held =
          state.kind !== "viewing" && state.base.rules.paused === true;
        return (
          <div className="flex items-center gap-2">
            <Checkbox
              className="relative after:absolute after:size-11"
              id={id}
              disabled={off}
              checked={held ? !rules.paused : Boolean(rules.paused)}
              onCheckedChange={(checked) =>
                update({
                  rules: {
                    ...rules,
                    paused: held ? !checked : checked === true,
                  },
                })
              }
            />
            <Label className="flex min-h-11 items-center" htmlFor={id}>
              {held ? "Resume wake-ups" : "Hold wake-ups"}
            </Label>
          </div>
        );
      }
      case "quiet":
        return (
          <>
            <div className="grid grid-cols-2 gap-3">
              {(["start", "end"] as const).map((key) => {
                const invalid =
                  Boolean(error) &&
                  (!parseUtcClock(window[key]) || window.start === window.end);
                return (
                  <div key={key} className="grid min-w-0 gap-2">
                    <Label htmlFor={id + key}>
                      {key === "start" ? "Quiet start" : "Quiet end"} (UTC)
                    </Label>
                    <Input
                      {...props}
                      id={id + key}
                      aria-invalid={invalid}
                      placeholder="HH:MM"
                      value={window[key]}
                      onChange={(e) =>
                        update({
                          quiet: {
                            ...window,
                            kind: "window",
                            [key]: e.currentTarget.value,
                          },
                        })
                      }
                    />
                  </div>
                );
              })}
            </div>
            {isOvernightQuietWindow(window.start, window.end) ? (
              <p>{window.end} is the following morning.</p>
            ) : null}
            <Button
              {...clear}
              onClick={() => update({ quiet: { kind: "none" } })}
            >
              Remove quiet hours
            </Button>
          </>
        );
      case "blockedActions":
        return (
          <>
            <Label htmlFor={id}>Blocked actions</Label>
            <Textarea
              {...props}
              rows={4}
              value={gov.raw ?? rules.blockedActions?.join("\n") ?? ""}
              onChange={(e) => {
                const raw = e.currentTarget.value;
                update(
                  {
                    rules: {
                      ...rules,
                      blockedActions: parseBlockedActionsInput(raw).actions,
                    },
                  },
                  raw,
                );
              }}
            />
          </>
        );
      default: {
        const value = rules[field];
        const [min, max] = RULE_LIMITS[field];
        return (
          <>
            {field === "maxApprovalTtlSeconds" ? (
              <div className="flex flex-wrap gap-2">
                {[3600, 86400, max].map((seconds) => (
                  <Button
                    key={seconds}
                    {...clear}
                    aria-pressed={value === seconds}
                    onClick={() =>
                      update({
                        rules: { ...rules, maxApprovalTtlSeconds: seconds },
                      })
                    }
                  >
                    {formatApprovalDuration(seconds)}
                  </Button>
                ))}
              </div>
            ) : null}
            <Label htmlFor={id}>{numeric[field]}</Label>
            <Input
              {...props}
              type="text"
              inputMode="numeric"
              value={gov.raw ?? String(value ?? "")}
              onChange={(e) => {
                const text = e.currentTarget.value;
                if (!text) return remove(field);
                update(
                  {
                    rules: {
                      ...rules,
                      [field]: /^\d+$/.test(text) ? Number(text) : NaN,
                    },
                  },
                  text,
                );
              }}
            />
            <p>
              Enter {min} to {max}.
              {field === "maxApprovalTtlSeconds" &&
              value &&
              Number.isInteger(value) &&
              value >= min &&
              value <= max
                ? " That is " + formatApprovalDuration(value) + "."
                : null}
            </p>
            <Button {...clear} onClick={() => remove(field)}>
              Remove this limit
            </Button>
            {gov.scope !== "workspace" ? (
              <p>Other limits still apply when you remove this one.</p>
            ) : null}
          </>
        );
      }
    }
  }
  return (
    <fieldset
      disabled={!busy && off}
      className="grid min-w-0 gap-2 justify-items-start [&>div]:w-full"
    >
      {control()}
      {error ? (
        <p className="text-danger" id={id + "-error"}>
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
