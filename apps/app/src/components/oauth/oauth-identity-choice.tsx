"use client";

import { HarnessIcon, SegmentedControl, SegmentedControlItem } from "@nech/ui";
import { Check } from "lucide-react";
import type * as React from "react";
import type { ExistingAi } from "../../lib/oauth-consent-model";
import { useAgentIdentity } from "../agents/agent-identity-preview";
import { OAuthAiPurpose } from "./oauth-ai-purpose";

export interface NewAi {
  readonly name: string;
  readonly provider: string;
  readonly kind: "agent" | "service";
}

export const CHOICE_ITEM_CLASS =
  "group w-full justify-start gap-2.5 border border-transparent px-3 py-2.5 text-left text-sm data-[checked]:border-edge data-[checked]:bg-surface";

export function CheckedMark(): React.JSX.Element {
  return (
    <Check
      className="ml-auto h-4 w-4 shrink-0 text-accent opacity-0 group-data-[checked]:opacity-100"
      aria-hidden="true"
    />
  );
}

export function ExistingAiHandle({
  ai,
  workspaceSlug,
}: {
  readonly ai: ExistingAi;
  readonly workspaceSlug: string;
}): React.JSX.Element | null {
  const handle = useAgentIdentity(workspaceSlug, ai.participantId).data
    ?.participant.handle;
  return handle === undefined || handle === null ? null : (
    <span className="block break-all text-xs font-normal text-ink-muted">
      @{handle}
    </span>
  );
}

function NewAiIdentity({ ai }: { readonly ai: NewAi }): React.JSX.Element {
  return (
    <div
      data-testid="oauth-new-ai"
      className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-ink"
    >
      <HarnessIcon harness={ai.provider} className="h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words">
        {ai.name.trim() === "" ? "No name yet" : ai.name.trim()}
        <span className="block text-xs font-normal text-ink-muted">
          {ai.kind === "service" ? "New service" : "New AI"}
        </span>
      </span>
    </div>
  );
}

export function OAuthIdentityChoice({
  offered,
  newAi,
  mode,
  onModeChange,
  workspaceSlug,
  submitting,
  purpose,
  onPurposeChange,
}: {
  readonly offered: ExistingAi | null;
  readonly newAi: NewAi;
  readonly mode: "create" | "existing";
  readonly onModeChange: (mode: "create" | "existing") => void;
  readonly workspaceSlug: string;
  readonly submitting: boolean;
  readonly purpose: string;
  readonly onPurposeChange: (purpose: string) => void;
}): React.JSX.Element {
  if (offered === null) return <NewAiIdentity ai={newAi} />;
  return (
    <div className="space-y-2.5">
      <SegmentedControl
        aria-label="AI in Nech"
        orientation="vertical"
        className="flex w-full flex-col items-stretch"
        value={mode}
        disabled={submitting}
        onValueChange={(value) => {
          if (value === "create" || value === "existing") onModeChange(value);
        }}
      >
        <SegmentedControlItem value="existing" className={CHOICE_ITEM_CLASS}>
          <HarnessIcon
            harness={offered.provider}
            className="h-4 w-4 shrink-0"
          />
          <span className="min-w-0 break-words">
            Continue as {offered.name}
            <ExistingAiHandle ai={offered} workspaceSlug={workspaceSlug} />
          </span>
          <CheckedMark />
        </SegmentedControlItem>
        <SegmentedControlItem value="create" className={CHOICE_ITEM_CLASS}>
          <HarnessIcon harness={newAi.provider} className="h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">
            Add as a new {newAi.kind === "service" ? "service" : "AI"}
          </span>
          <CheckedMark />
        </SegmentedControlItem>
      </SegmentedControl>
      {mode === "create" ? (
        <OAuthAiPurpose
          newAi={newAi}
          purpose={purpose}
          onPurposeChange={onPurposeChange}
          submitting={submitting}
        />
      ) : null}
    </div>
  );
}
