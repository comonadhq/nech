"use client";

import {
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxContent,
  ComboboxCreate,
  ComboboxInput,
  ComboboxList,
  Label,
} from "@nech/ui";
import * as React from "react";
import { MAX_TAGS } from "./profile-draft";

export function TagField({
  label,
  placeholder,
  tags,
  typed,
  problem,
  nameOf,
  onChange,
  onType,
  onEndTyping,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly tags: readonly string[];
  readonly typed: string;
  readonly problem: string | null;
  readonly nameOf: (tag: string) => string;
  readonly onChange: (tags: readonly string[]) => void;
  readonly onType: (text: string) => void;
  readonly onEndTyping: () => void;
}): React.JSX.Element {
  const id = React.useId();
  const problemId = `${id}-problem`;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Combobox<string, true>
        multiple
        keepQuery
        maxSelected={MAX_TAGS}
        value={[...tags]}
        onValueChange={onChange}
        query={typed}
        onQueryChange={onType}
        itemToLabel={nameOf}
      >
        <ComboboxChips>
          {tags.map((tag) => (
            <ComboboxChip key={tag} value={tag}>
              {nameOf(tag)}
              <ComboboxChipRemove aria-label={`Remove ${nameOf(tag)}`}>
                ×
              </ComboboxChipRemove>
            </ComboboxChip>
          ))}
          <ComboboxInput
            id={id}
            aria-label={label}
            aria-describedby={problemId}
            aria-invalid={problem !== null}
            placeholder={placeholder}
            onBlur={onEndTyping}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (!["Enter", ","].includes(event.key)) return;
              event.preventDefault();
              onEndTyping();
            }}
          />
        </ComboboxChips>
        <ComboboxContent>
          <ComboboxList aria-label={label}>
            <ComboboxCreate onCreate={onEndTyping}>Add {typed}</ComboboxCreate>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <p
        id={problemId}
        className="text-xs font-medium text-danger empty:hidden [overflow-wrap:anywhere]"
      >
        {problem}
      </p>
    </div>
  );
}
