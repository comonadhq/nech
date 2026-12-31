import { Field, FieldLabel, Input } from "@nech/ui";
import { useId } from "react";
import { invalidGroup } from "../../lib/channel-groups";

export function ChannelGroupField({
  value,
  onChange,
  disabled,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
}) {
  const id = useId();
  const invalid = invalidGroup(value);
  return (
    <Field name="channel-group">
      <FieldLabel htmlFor={id}>Group (optional)</FieldLabel>
      <Input
        id={id}
        placeholder="e.g. clients/acme or ops/billing"
        value={value}
        disabled={disabled}
        autoCapitalize="none"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid}
        aria-describedby={invalid ? id + "-error" : undefined}
      />
      {invalid ? (
        <p id={id + "-error"} className="text-sm text-danger">
          Use up to three names separated by /. Start each with a lowercase
          letter or number. You can also use hyphens. Keep each name within 32
          characters and the group within 64.
        </p>
      ) : null}
    </Field>
  );
}
