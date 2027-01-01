"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@nech/ui";
import type * as React from "react";
import type { OAuthWorkspaceOption } from "../../lib/oauth-consent-model";

export function OAuthWorkspaceSelect({
  workspaces,
  selectedId,
  submitting,
  onSelect,
}: {
  readonly workspaces: readonly OAuthWorkspaceOption[];
  readonly selectedId: string;
  readonly submitting: boolean;
  readonly onSelect: (workspaceId: string) => void;
}): React.JSX.Element {
  return (
    <Select
      value={selectedId}
      onValueChange={(value) => {
        if (typeof value === "string") onSelect(value);
      }}
    >
      <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
        Workspace
      </SelectLabel>
      <SelectTrigger disabled={submitting}>
        <SelectValue placeholder="Select a Workspace" />
      </SelectTrigger>
      <SelectContent>
        <SelectList>
          {workspaces.map((item) => {
            const label = `${item.workspaceName} (/${item.workspaceSlug} · ${item.role})`;
            return (
              <SelectItem
                key={item.workspaceId}
                value={item.workspaceId}
                label={label}
              >
                {label}
              </SelectItem>
            );
          })}
        </SelectList>
      </SelectContent>
    </Select>
  );
}
