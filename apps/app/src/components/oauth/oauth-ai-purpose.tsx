"use client";

import { Field, FieldLabel, Input } from "@nech/ui";
import type * as React from "react";
import type { NewAi } from "./oauth-identity-choice";

export function OAuthAiPurpose({
  newAi,
  purpose,
  onPurposeChange,
  submitting,
}: {
  readonly newAi: NewAi;
  readonly purpose: string;
  readonly onPurposeChange: (purpose: string) => void;
  readonly submitting: boolean;
}): React.JSX.Element {
  return (
    <Field name="oauth-ai-purpose">
      <FieldLabel htmlFor="oauth-ai-purpose">What is this one for?</FieldLabel>
      <Input
        id="oauth-ai-purpose"
        value={purpose}
        maxLength={60}
        placeholder="work"
        disabled={submitting}
        onChange={(event) => onPurposeChange(event.target.value)}
      />
      <p className="text-xs font-normal text-ink-secondary wrap-anywhere">
        {newAi.kind === "service" ? "New service" : "New AI"}. Its name here:{" "}
        <span className="text-ink">{newAi.name}</span>
      </p>
    </Field>
  );
}
