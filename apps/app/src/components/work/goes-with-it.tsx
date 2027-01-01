"use client";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  CompactButton,
} from "@nech/ui";
import { Bookmark, FileText, X } from "lucide-react";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import {
  findFactRule,
  type PickedFact,
  type PickedFile,
} from "../../lib/new-handoff";
import { ReadFailure } from "./new-work-fields";
import { checkFacts, useThingsToAdd } from "./use-things-to-add";

const MAX_FACTS = 20;
const MAX_FILES = 50;
const LABEL = "Add a fact or a file";

interface Things {
  readonly facts: readonly PickedFact[];
  readonly files: readonly PickedFile[];
}

function describeCheck({ check }: PickedFact): string | null {
  switch (check?.kind) {
    case undefined:
      return null;
    case "changed":
      return `This fact changed. It says now: ${showHiddenCharacters(check.title)}`;
    case "gone":
      return "This fact is not there any more. Remove it.";
    case "unread":
      return "Could not check this fact.";
    default: {
      const unhandled: never = check;
      return unhandled;
    }
  }
}

function Thing({
  icon,
  name,
  isReadOnly,
  onRemove,
  children,
}: {
  readonly icon: React.ReactNode;
  readonly name: string;
  readonly isReadOnly: boolean;
  readonly onRemove: () => void;
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <li className="flex items-start gap-2">
      <span className="mt-1 text-ink-muted">{icon}</span>
      <div className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">
        {name}
        {children}
      </div>
      <CompactButton
        variant="ghost"
        size="bar-icon"
        aria-label={`Remove ${name}`}
        disabled={isReadOnly}
        onClick={onRemove}
      >
        <X aria-hidden="true" className="h-4 w-4" />
      </CompactButton>
    </li>
  );
}

export function GoesWithIt({
  workspaceSlug,
  chatId,
  chatsWithoutPerson,
  facts,
  files,
  isReadOnly,
  onChange,
}: Things & {
  readonly workspaceSlug: string;
  readonly chatId: string | null;
  readonly chatsWithoutPerson: ReadonlySet<string>;
  readonly isReadOnly: boolean;
  readonly onChange: (next: Partial<Things>) => void;
}): React.JSX.Element {
  const headingId = React.useId();
  const [query, setQuery] = React.useState("");
  const toAdd = useThingsToAdd(workspaceSlug, chatId);
  const picked = new Set([...facts, ...files].map(({ id }) => id));
  const isNew = ({ id }: { readonly id: string }) => !picked.has(id);
  const newFacts = facts.length >= MAX_FACTS ? [] : toAdd.facts.filter(isNew);
  const newFiles =
    files.length >= MAX_FILES
      ? []
      : toAdd.files.filter(
          (file) => isNew(file) && !chatsWithoutPerson.has(file.conversationId),
        );

  function add(id: string | null) {
    setQuery("");
    const fact = newFacts.find((one) => one.id === id);
    const file = newFiles.find((one) => one.id === id);
    if (fact !== undefined) onChange({ facts: [...facts, fact] });
    if (file !== undefined) onChange({ files: [...files, file] });
  }
  const replace = (next: PickedFact) =>
    onChange({ facts: facts.map((one) => (one.id === next.id ? next : one)) });

  return (
    <section aria-labelledby={headingId} className="grid gap-2">
      <h3 id={headingId} className="text-sm leading-none font-medium">
        Goes with it
      </h3>
      {picked.size === 0 ? null : (
        <ul className="grid gap-1">
          {facts.map((fact) => (
            <Thing
              key={fact.id}
              icon={<Bookmark aria-hidden="true" className="h-4 w-4" />}
              name={showHiddenCharacters(fact.title)}
              isReadOnly={isReadOnly}
              onRemove={() =>
                onChange({ facts: facts.filter(({ id }) => id !== fact.id) })
              }
            >
              {fact.check === null ? null : (
                <p className="mt-1 text-danger">{describeCheck(fact)}</p>
              )}
              {fact.check?.kind === "changed" ? (
                <CompactButton
                  type="button"
                  size="form"
                  variant="secondary"
                  className="mt-1"
                  onClick={() => {
                    if (fact.check?.kind === "changed")
                      replace({ ...fact, ...fact.check, check: null });
                  }}
                >
                  Use the new text
                </CompactButton>
              ) : null}
            </Thing>
          ))}
          {files.map((file) => (
            <Thing
              key={file.id}
              icon={<FileText aria-hidden="true" className="h-4 w-4" />}
              name={showHiddenCharacters(file.name)}
              isReadOnly={isReadOnly}
              onRemove={() =>
                onChange({ files: files.filter(({ id }) => id !== file.id) })
              }
            >
              {chatsWithoutPerson.has(file.conversationId) ? (
                <p className="mt-1 text-danger">
                  This person or AI is not in the chat of this file. Remove it.
                </p>
              ) : null}
            </Thing>
          ))}
        </ul>
      )}
      <p aria-live="polite" className="text-xs text-danger empty:sr-only">
        {findFactRule(facts)}
      </p>
      {facts.some(({ check }) => check?.kind === "unread") ? (
        <CompactButton
          type="button"
          size="form"
          variant="secondary"
          className="justify-self-start"
          onClick={async () => {
            onChange({ facts: await checkFacts(workspaceSlug, facts) });
          }}
        >
          Check again
        </CompactButton>
      ) : null}
      {toAdd.hasFailed ? (
        <ReadFailure
          text="Unable to read the facts and files."
          onRetry={toAdd.refresh}
        />
      ) : null}
      <Combobox<string>
        value={null}
        query={query}
        readOnly={isReadOnly}
        onQueryChange={setQuery}
        onValueChange={add}
        itemToLabel={(id) =>
          newFacts.find((one) => one.id === id)?.title ??
          newFiles.find((one) => one.id === id)?.name ??
          ""
        }
      >
        <ComboboxInput
          name="facts"
          className="h-10"
          aria-label={LABEL}
          placeholder={LABEL}
        />
        <ComboboxContent>
          <ComboboxList aria-label={LABEL}>
            {newFacts.map(({ id, title }) => (
              <ComboboxItem key={id} value={id} label={title}>
                <Bookmark
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-ink-muted"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {showHiddenCharacters(title)}
                </span>
              </ComboboxItem>
            ))}
            {newFiles.map(({ id, name }) => (
              <ComboboxItem key={id} value={id} label={name}>
                <FileText
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-ink-muted"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {showHiddenCharacters(name)}
                </span>
              </ComboboxItem>
            ))}
          </ComboboxList>
          <ComboboxEmpty>No fact or file has this name.</ComboboxEmpty>
        </ComboboxContent>
      </Combobox>
      {toAdd.readMore === null ? null : (
        <CompactButton
          type="button"
          size="form"
          variant="ghost"
          className="justify-self-start"
          onClick={toAdd.readMore}
        >
          Show older facts too
        </CompactButton>
      )}
    </section>
  );
}
