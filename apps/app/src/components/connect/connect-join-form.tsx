"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Field,
  FieldLabel,
  Input,
} from "@nech/ui";
import * as React from "react";
import type { JoinDetails } from "./use-connect-join";

const EXTRA_FIELDS = [
  ["handle", "Handle", 32],
  ["description", "Description", 500],
  ["domain", "Domain", 253],
] as const;

export function ConnectJoinForm({
  nameLabel,
  namePlaceholder,
  submitLabel,
  extraFields = false,
  busy,
  error,
  onJoin,
}: {
  readonly nameLabel: string;
  readonly namePlaceholder: string;
  readonly submitLabel: string;
  readonly extraFields?: boolean;
  readonly busy: boolean;
  readonly error: string;
  readonly onJoin: (details: JoinDetails) => Promise<void>;
}): React.JSX.Element {
  const id = React.useId();

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: keyof JoinDetails) =>
      String(form.get(name) ?? "").trim();
    void onJoin({
      displayName: value("displayName"),
      handle: value("handle"),
      description: value("description"),
      domain: value("domain"),
    });
  }

  return (
    <form method="post" className="space-y-4" onSubmit={submit}>
      <Field name="displayName">
        <FieldLabel htmlFor={id + "displayName"}>{nameLabel}</FieldLabel>
        <Input
          id={id + "displayName"}
          name="displayName"
          autoComplete="name"
          required
          maxLength={80}
          placeholder={namePlaceholder}
          disabled={busy}
        />
      </Field>
      {extraFields ? (
        <Collapsible>
          <CollapsibleTrigger className="text-sm font-medium text-accent hover:underline">
            More details for a service
          </CollapsibleTrigger>
          <CollapsiblePanel className="space-y-4 pt-3">
            {EXTRA_FIELDS.map(([name, label, maxLength]) => (
              <Field key={name} name={name}>
                <FieldLabel htmlFor={id + name}>{label} (optional)</FieldLabel>
                <Input
                  id={id + name}
                  name={name}
                  maxLength={maxLength}
                  disabled={busy}
                />
              </Field>
            ))}
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
      {error ? (
        <Alert tone="danger">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        className="w-full sm:w-auto"
        type="submit"
        disabled={busy}
      >
        {busy ? "Joining" : submitLabel}
      </Button>
    </form>
  );
}
