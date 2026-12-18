"use client";
import {
  scanInlineMentions,
  type WorkspaceShellActiveConversationDto,
} from "@nech/contracts";
import {
  Alert,
  Badge,
  TriggerMenu,
  TriggerMenuInput,
  TriggerMenuContent,
  TriggerMenuList,
  TriggerMenuItem,
  TriggerMenuEmpty,
} from "@nech/ui";
import * as React from "react";

export type ActiveMemberOption =
  NonNullable<WorkspaceShellActiveConversationDto>["members"][number];
interface ComposerProps {
  readonly members: readonly ActiveMemberOption[];
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly id: string;
  readonly disabled: boolean;
  readonly placeholder?: string;
}
export function MessageComposer({
  members,
  value,
  onChange,
  id,
  disabled,
  placeholder,
}: ComposerProps) {
  const [query, setQuery] = React.useState("");
  const matches = members.filter((member) =>
    [member.handle, member.displayName].some((label) =>
      label.toLowerCase().includes(query.toLowerCase()),
    ),
  );
  const distinct = new Set<string>();
  const preview = new Set<ActiveMemberOption>();
  for (const { token } of scanInlineMentions([{ type: "text", text: value }])
    .spans) {
    distinct.add(
      token.kind === "handle" ? "@" + token.handle : token.participantId,
    );
    const member = members.find((item) =>
      token.kind === "handle"
        ? token.handle === item.handle
        : token.participantId === item.participantId,
    );
    if (member) preview.add(member);
  }
  return (
    <>
      <TriggerMenu
        triggers={[{ char: "@", insert: (item) => "@" + item.value + " " }]}
        onQueryChange={setQuery}
        autoHighlight
      >
        <TriggerMenuInput
          id={id}
          rows={2}
          placeholder={placeholder}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <TriggerMenuContent side="top">
          <TriggerMenuList aria-label="Mention a member">
            {matches.map((member) => (
              <TriggerMenuItem
                key={member.participantId}
                value={member.handle}
                label={member.handle}
              >
                @{member.handle} · {member.displayName} · {member.kind}
              </TriggerMenuItem>
            ))}
            <TriggerMenuEmpty>No matching members</TriggerMenuEmpty>
          </TriggerMenuList>
        </TriggerMenuContent>
      </TriggerMenu>
      {preview.size > 0 ? (
        <div aria-label="Mention preview" className="flex flex-wrap gap-1">
          {[...preview].map((member) => (
            <Badge key={member.participantId} tone="accent">
              @{member.handle}
            </Badge>
          ))}
        </div>
      ) : null}
      {distinct.size > 50 ? (
        <Alert tone="warning">Only the first 50 mentions notify</Alert>
      ) : null}
    </>
  );
}
