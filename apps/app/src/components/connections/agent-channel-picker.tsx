"use client";

import {
  Badge,
  Checkbox,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Label,
} from "@nech/ui";
import { ChevronDown, Hash, Lock } from "lucide-react";
import type * as React from "react";
import type { EnrollableChannelPlan } from "../../lib/agent-onboarding-model";

export interface AgentChannelPickerProps {
  readonly plan: EnrollableChannelPlan;
  readonly joinGeneral: boolean;
  readonly onJoinGeneralChange: (checked: boolean) => void;
  readonly selectedChannelIds: readonly string[];
  readonly onToggleChannel: (conversationId: string, checked: boolean) => void;
  readonly disabled?: boolean | undefined;
  readonly idPrefix?: string | undefined;
}

export function AgentChannelPicker({
  plan,
  joinGeneral,
  onJoinGeneralChange,
  selectedChannelIds,
  onToggleChannel,
  disabled = false,
  idPrefix = "conn",
}: AgentChannelPickerProps): React.JSX.Element {
  const generalId = `${idPrefix}-join-general`;
  const capReached = selectedChannelIds.length >= plan.maxExtraChannels;

  return (
    <div
      className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3"
      data-testid="agent-channel-picker"
    >
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={generalId}
          data-testid="conn-join-general"
          checked={joinGeneral}
          disabled={disabled}
          onCheckedChange={(checked) => onJoinGeneralChange(checked === true)}
        />
        <div className="min-w-0 space-y-0.5">
          <Label
            htmlFor={generalId}
            className="cursor-pointer text-sm font-medium text-ink"
          >
            Join #general automatically (recommended)
          </Label>
          <p className="text-xs text-ink-muted">
            Enrolls this agent into #general so it can post updates, request
            details, and save memories under its own name immediately.
          </p>
        </div>
      </div>

      {plan.extraChannels.length > 0 ? (
        <Collapsible defaultOpen={false}>
          <CollapsibleTrigger
            data-testid="agent-extra-channels-toggle"
            className="w-auto justify-start gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
          >
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Also enroll in other channels ({selectedChannelIds.length}/
              {plan.maxExtraChannels})
            </span>
          </CollapsibleTrigger>
          <CollapsiblePanel className="mt-2.5">
            <div className="flex flex-wrap gap-2">
              {plan.extraChannels.map((channel) => {
                const isChecked = selectedChannelIds.includes(
                  channel.conversationId,
                );
                const checkboxId = `${idPrefix}-channel-${channel.conversationId}`;
                return (
                  <div
                    key={channel.conversationId}
                    className="inline-flex items-center gap-2 rounded-md border border-edge bg-surface px-2.5 py-1.5"
                  >
                    <Checkbox
                      id={checkboxId}
                      checked={isChecked}
                      disabled={disabled || (!isChecked && capReached)}
                      onCheckedChange={(checked) =>
                        onToggleChannel(
                          channel.conversationId,
                          checked === true,
                        )
                      }
                    />
                    <Label
                      htmlFor={checkboxId}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink"
                    >
                      {channel.kind === "private_channel" ? (
                        <Lock
                          className="h-3 w-3 shrink-0 text-ink-muted"
                          aria-hidden="true"
                        />
                      ) : (
                        <Hash
                          className="h-3 w-3 shrink-0 text-ink-muted"
                          aria-hidden="true"
                        />
                      )}
                      <span>{channel.slug}</span>
                      {channel.kind === "private_channel" ? (
                        <Badge tone="neutral">Private</Badge>
                      ) : null}
                    </Label>
                  </div>
                );
              })}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </div>
  );
}
