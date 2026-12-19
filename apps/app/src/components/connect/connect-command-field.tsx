"use client";

import { Button, Field, FieldLabel, Input } from "@nech/ui";
import { Check, Copy } from "lucide-react";
import * as React from "react";

export function ConnectCommandField({
  label,
  command,
}: {
  readonly label: string;
  readonly command: string;
}) {
  const id = React.useId();
  const [feedback, setFeedback] = React.useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFeedback("Copied");
    } catch {
      setFeedback("Select and copy the command manually.");
    }
  }

  return (
    <Field name={id}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex min-w-0 gap-2">
        <Input
          id={id}
          readOnly
          value={command}
          className="min-w-0 flex-1 font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          type="button"
          variant="secondary"
          aria-label={"Copy " + label}
          onClick={() => void copy()}
        >
          {feedback === "Copied" ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <Copy aria-hidden="true" className="size-4" />
          )}{" "}
          Copy
        </Button>
      </div>
      <span className="text-xs text-ink-muted" aria-live="polite">
        {feedback}
      </span>
    </Field>
  );
}
