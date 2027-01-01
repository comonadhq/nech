"use client";

import {
  cn,
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  CompactButton,
  Field,
  FieldError,
  FieldLabel,
  Input,
  ParticipantAvatar,
  Textarea,
} from "@nech/ui";
import { Eye } from "lucide-react";
import * as React from "react";
import { describeReaders, type ChatChoice } from "../../lib/new-work";
import { useWrittenBefore } from "../use-written-before";
import { Choice } from "../workspace-chrome";
import type { PersonChoice, ReadersOfChat } from "./use-new-work-choices";

export function FormText({
  name,
  label,
  value,
  problem,
  rows,
  placeholder,
  isReadOnly,
  onChange,
}: {
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly problem: string | null;
  readonly rows?: number;
  readonly placeholder?: string;
  readonly isReadOnly: boolean;
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  const field = React.useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  useWrittenBefore(field, value, onChange);
  const control = {
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => {
      field.current = node;
    },
    name,
    value,
    placeholder,
    readOnly: isReadOnly,
    onChange: (event: { readonly currentTarget: { readonly value: string } }) =>
      onChange(event.currentTarget.value),
  };
  return (
    <Field invalid={problem !== null}>
      <FieldLabel>{label}</FieldLabel>
      {rows === undefined ? (
        <Input {...control} />
      ) : (
        <Textarea
          {...control}
          rows={rows}
          className={cn(
            "field-sizing-content max-h-80",
            rows > 2 ? "min-h-26" : "min-h-16",
          )}
        />
      )}
      <FieldError>{problem}</FieldError>
    </Field>
  );
}

export function PersonField({
  label,
  isLabelShown = true,
  people,
  person,
  problem,
  failure,
  isReadOnly,
  onRetry,
  onChange,
}: {
  readonly label: string;
  readonly isLabelShown?: boolean;
  readonly people: readonly PersonChoice[] | undefined;
  readonly person: PersonChoice | null;
  readonly problem: string | null;
  readonly failure: string;
  readonly isReadOnly: boolean;
  readonly onRetry: () => void;
  readonly onChange: (personId: string | null) => void;
}): React.JSX.Element {
  if (people === undefined && failure !== "")
    return <ReadFailure text="Unable to read the people." onRetry={onRetry} />;
  return (
    <Field invalid={problem !== null}>
      <FieldLabel className={isLabelShown ? undefined : "sr-only"}>
        {label}
      </FieldLabel>
      <Combobox<string>
        value={person?.id ?? null}
        readOnly={isReadOnly}
        onValueChange={onChange}
        itemToLabel={(id) => people?.find((one) => one.id === id)?.name ?? ""}
      >
        <ComboboxInput
          name="person"
          className="h-10"
          placeholder={
            people === undefined ? "Loading" : "Find a person or an AI"
          }
        />
        <ComboboxContent>
          <ComboboxList aria-label={label}>
            {(people ?? []).map(({ id, name, detail, party }) => (
              <ComboboxItem key={id} value={id} label={name}>
                <ParticipantAvatar
                  size="row"
                  displayName={party.displayName}
                  participantId={id}
                  senderKind={party.kind}
                  primaryProvider={party.primaryProvider ?? null}
                />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {name}
                </span>
                <span className="max-w-1/2 truncate text-ink-muted">
                  {detail}
                </span>
              </ComboboxItem>
            ))}
          </ComboboxList>
          <ComboboxEmpty>Nobody here has this name.</ComboboxEmpty>
        </ComboboxContent>
      </Combobox>
      <FieldError>{problem}</FieldError>
    </Field>
  );
}

export function ReadFailure({
  text,
  onRetry,
}: {
  readonly text: string;
  readonly onRetry: () => void;
}): React.JSX.Element {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
      {text}
      <CompactButton
        type="button"
        variant="secondary"
        size="form"
        onClick={onRetry}
      >
        Try again
      </CompactButton>
    </p>
  );
}

export function ChatField({
  chats,
  chat,
  hasPerson,
  hasFailed,
  isReadOnly,
  onRetry,
  onChange,
}: {
  readonly chats: readonly ChatChoice[] | undefined;
  readonly chat: ChatChoice | null;
  readonly hasPerson: boolean;
  readonly hasFailed: boolean;
  readonly isReadOnly: boolean;
  readonly onRetry: () => void;
  readonly onChange: (chatId: string) => void;
}): React.JSX.Element {
  if (hasFailed)
    return <ReadFailure text="Unable to read the chats." onRetry={onRetry} />;
  const missing = {
    id: "",
    label:
      chats !== undefined
        ? "You are in no channel"
        : hasPerson
          ? "Loading"
          : "Choose a person first",
  };
  return (
    <Choice
      label="Chat"
      value={chat?.id ?? missing.id}
      options={chat === null ? [missing] : (chats ?? [])}
      disabled={isReadOnly || chats === undefined || chats.length === 0}
      onChange={onChange}
    />
  );
}

export function ReadersLine({
  chat,
  readers,
  viewerId,
}: {
  readonly chat: ChatChoice | null;
  readonly readers: ReadersOfChat;
  readonly viewerId: string;
}): React.JSX.Element {
  if (readers.hasFailed)
    return (
      <ReadFailure
        text="Unable to read who is in this chat."
        onRetry={readers.refresh}
      />
    );
  return (
    <p
      aria-live="polite"
      data-testid="new-work-readers"
      className="flex min-h-5 items-start gap-2 text-sm text-ink-secondary"
    >
      {chat === null || readers.list === undefined ? null : (
        <>
          <Eye aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0">
            {describeReaders(chat, readers.list, viewerId)}
          </span>
        </>
      )}
    </p>
  );
}
