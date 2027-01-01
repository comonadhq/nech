import { Button, SegmentedControl, SegmentedControlItem } from "@nech/ui";
import * as React from "react";
import { formatDirectMessageLabel } from "../../lib/chats-model";
import { Choice, TextField } from "../workspace-chrome";
import {
  GOVERNANCE_SCOPES,
  participantLabel,
  type GovernanceScope,
} from "./governance-view-model";
import type {
  GovernanceClientProps,
  GovernanceData,
} from "./use-governance-data";
import type { RulePaneNav } from "./use-rule-pane";

const labels = {
  workspace: "Workspace",
  channel: "Channel",
  participant: "Person or AI",
  request: "Request",
};

export function chatChoices(props: GovernanceClientProps, viewer: string) {
  return [
    ...props.channels.map((c) => ({
      id: c.conversationId,
      label: "#" + c.slug,
    })),
    ...props.direct.map((d) => ({
      id: d.conversationId,
      label: formatDirectMessageLabel(d, viewer) || "Direct message",
    })),
  ];
}

export function ScopeControls({
  gov,
  nav,
  props,
  viewer,
}: {
  readonly gov: GovernanceData;
  readonly nav: RulePaneNav;
  readonly props: GovernanceClientProps;
  readonly viewer: string;
}) {
  const { scope, target } = gov;
  const [filter, search] = React.useState("");
  const chats = chatChoices(props, viewer);
  const requests =
    props.requests?.filter((r) =>
      r.title.toLowerCase().includes(filter.trim().toLowerCase()),
    ) ?? [];
  return (
    <div className="flex flex-wrap items-end gap-3 px-4 py-2">
      <SegmentedControl<GovernanceScope>
        aria-label="Rules for"
        className="grid w-full grid-cols-2 @min-[30rem]/list:flex @min-[30rem]/list:w-auto"
        value={scope}
        onValueChange={(next) => {
          if (next && next !== scope) nav.navigate({ scope: next });
        }}
      >
        {GOVERNANCE_SCOPES.map((s) => (
          <SegmentedControlItem
            key={s}
            value={s}
            disabled={nav.busy}
            className="min-w-0 data-[checked]:bg-surface data-[checked]:shadow-xs max-md:min-h-11 touch:min-h-11"
          >
            {labels[s]}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      {scope === "channel" ? (
        <div className="min-w-0 grow basis-44">
          <Choice
            label="Choose a channel"
            value={target?.scope === "channel" ? target.conversationId : ""}
            disabled={nav.busy}
            options={props.channels.map((c) => ({
              id: c.conversationId,
              label: "#" + c.slug,
            }))}
            onChange={(conversationId) =>
              nav.navigate({ scope, conversationId })
            }
          />
        </div>
      ) : null}
      {scope === "participant" ? (
        <div className="min-w-0 grow basis-52">
          <Choice
            label="Choose a person or AI"
            value={target?.scope === "participant" ? target.participantId : ""}
            disabled={nav.busy}
            options={props.participants.map((p) => ({
              id: p.participantId,
              label: participantLabel(p),
            }))}
            onChange={(participantId) =>
              nav.navigate({
                scope,
                participantId,
                conversationId: props.conversationId,
              })
            }
          />
        </div>
      ) : null}
      {scope === "request" ? (
        target ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere]">
            {props.requestTitle}
            <Button
              variant="secondary"
              size="lg"
              disabled={nav.busy}
              onClick={() => nav.navigate({ scope })}
            >
              Choose another request
            </Button>
          </div>
        ) : (
          <div className="grid w-full min-w-0 gap-2">
            <TextField
              label="Find a recent request"
              value={filter}
              onChange={search}
            />
            {requests.length ? (
              <Choice
                label="Choose a request"
                value=""
                options={requests.map((r) => ({
                  id: r.id,
                  label:
                    r.title +
                    " in " +
                    (chats.find((c) => c.id === r.conversationId)?.label ??
                      "this chat"),
                }))}
                onChange={(requestId) => nav.navigate({ scope, requestId })}
              />
            ) : (
              <p>
                No recent requests match. You can open any request from Work.
              </p>
            )}
          </div>
        )
      ) : null}
    </div>
  );
}
