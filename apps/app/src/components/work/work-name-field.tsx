"use client";

import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  Field,
  FieldError,
  FieldLabel,
} from "@nech/ui";
import type * as React from "react";
import { readStoredText, showStoredText } from "../../lib/approval-text";
import type { LinkedWork, NewHandoffDraft } from "../../lib/new-handoff";

export function WorkNameField({
  title,
  linked,
  tasks,
  problem,
  isReadOnly,
  onChange,
}: {
  readonly title: string;
  readonly linked: LinkedWork | null;
  readonly tasks: readonly LinkedWork[];
  readonly problem: string | null;
  readonly isReadOnly: boolean;
  readonly onChange: (
    next: Partial<Pick<NewHandoffDraft, "title" | "work" | "chatId">>,
  ) => void;
}): React.JSX.Element {
  const ownText = title === "" ? null : title;
  return (
    <Field invalid={problem !== null}>
      <FieldLabel>Name of the work</FieldLabel>
      <Combobox<string>
        allowCustomValue
        value={linked?.id ?? ownText}
        query={title}
        readOnly={isReadOnly}
        itemToLabel={(id) => (id === linked?.id ? title : id)}
        onQueryChange={(text) =>
          onChange(text === "" ? { title: "", work: null } : { title: text })
        }
        onValueChange={(id) => {
          const task = tasks.find((one) => one.id === id);
          if (task !== undefined)
            onChange({
              title: readStoredText(task.title),
              work: task,
              chatId: task.chat.id,
            });
        }}
      >
        <ComboboxInput
          name="title"
          className="h-10"
          placeholder={
            tasks.length === 0 ? undefined : "Write a name, or choose your task"
          }
        />
        {tasks.length === 0 ? null : (
          <ComboboxContent>
            <ComboboxList aria-label="Your tasks">
              {tasks.map(({ id, title: name, chat }) => (
                <ComboboxItem key={id} value={id} label={name}>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {showStoredText(name)}
                  </span>
                  <span className="max-w-1/2 truncate text-ink-muted">
                    {chat.label}
                  </span>
                </ComboboxItem>
              ))}
            </ComboboxList>
          </ComboboxContent>
        )}
      </Combobox>
      <FieldError>{problem}</FieldError>
    </Field>
  );
}
