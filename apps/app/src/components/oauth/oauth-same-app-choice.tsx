"use client";

import { HarnessIcon, SegmentedControl, SegmentedControlItem } from "@nech/ui";
import type * as React from "react";
import type { ExistingAi, SameAppAi } from "../../lib/oauth-consent-model";
import { OAuthAiPurpose } from "./oauth-ai-purpose";
import {
  CheckedMark,
  CHOICE_ITEM_CLASS,
  ExistingAiHandle,
  type NewAi,
} from "./oauth-identity-choice";

const SECOND = "second";

export type SameAppAnswer =
  | { readonly kind: "open" }
  | { readonly kind: "second" }
  | { readonly kind: "existing"; readonly ai: ExistingAi };

export function OAuthSameAppChoice({
  app,
  ais,
  answer,
  onAnswer,
  newAi,
  purpose,
  onPurposeChange,
  workspaceSlug,
  submitting,
}: {
  readonly app: string;
  readonly ais: readonly SameAppAi[];
  readonly answer: SameAppAnswer;
  readonly onAnswer: (connectionId: string | null) => void;
  readonly newAi: NewAi;
  readonly purpose: string;
  readonly onPurposeChange: (purpose: string) => void;
  readonly workspaceSlug: string;
  readonly submitting: boolean;
}): React.JSX.Element {
  const chosen = answer.kind === "existing" ? answer.ai : null;
  const isSameApp = ais.some(
    ({ connectionId }) => connectionId === chosen?.connectionId,
  );
  const items = [
    ...ais.map((ai) => ({ ai, label: `Yes, it is ${ai.name}`, note: ai.note })),
    ...(chosen === null || isSameApp
      ? []
      : [{ ai: chosen, label: `Use ${chosen.name}`, note: "" }]),
  ];
  return (
    <div className="space-y-2.5" data-testid="oauth-same-app">
      <p className="text-sm font-medium text-ink">
        You already have {app} here. Is this the same one?
      </p>
      <SegmentedControl
        aria-label={`Is this the same ${app}?`}
        orientation="vertical"
        className="flex w-full flex-col items-stretch"
        value={answer.kind === "open" ? null : (chosen?.connectionId ?? SECOND)}
        disabled={submitting}
        onValueChange={(value) => {
          if (typeof value === "string") {
            onAnswer(value === SECOND ? null : value);
          }
        }}
      >
        {items.map(({ ai, label, note }) => (
          <SegmentedControlItem
            key={ai.connectionId}
            value={ai.connectionId}
            className={CHOICE_ITEM_CLASS}
          >
            <HarnessIcon harness={ai.provider} className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              {label}
              <ExistingAiHandle ai={ai} workspaceSlug={workspaceSlug} />
              <span className="block text-xs font-normal text-ink-secondary">
                {note}
              </span>
            </span>
            <CheckedMark />
          </SegmentedControlItem>
        ))}
        <SegmentedControlItem value={SECOND} className={CHOICE_ITEM_CLASS}>
          <span className="min-w-0 break-words">No, it is a different one</span>
          <CheckedMark />
        </SegmentedControlItem>
      </SegmentedControl>
      {isSameApp ? (
        <p className="text-xs font-normal text-ink-secondary">
          It then reads the same chats as now. Say yes only when you started
          this sign-in in {app} yourself.
        </p>
      ) : null}
      {answer.kind === "second" ? (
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
