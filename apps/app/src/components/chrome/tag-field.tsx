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
import { addTypedTags, type TagList } from "../../lib/tag-list";
import { useAfterPress } from "./use-after-press";

export function TagField({
  label,
  name,
  placeholder,
  tags,
  typed,
  limit,
  problem,
  isFilter = false,
  nameOf = (tag) => tag,
  onChange,
  onType,
  onEndTyping,
}: {
  readonly label: string;
  readonly name?: string;
  readonly placeholder: string;
  readonly tags: readonly string[];
  readonly typed: string;
  readonly limit: number;
  readonly problem: string | null;
  readonly isFilter?: boolean;
  readonly nameOf?: (tag: string) => string;
  readonly onChange: (tags: readonly string[]) => void;
  readonly onType: (text: string) => void;
  readonly onEndTyping: () => void;
}): React.JSX.Element {
  const id = React.useId();
  const problemId = `${id}-problem`;
  const endAfterPress = useAfterPress(onEndTyping);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Combobox<string, true>
        multiple
        keepQuery
        maxSelected={limit}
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
            {...(name === undefined ? {} : { name })}
            aria-label={label}
            aria-describedby={problemId}
            aria-invalid={problem !== null}
            placeholder={placeholder}
            {...(isFilter ? {} : { onBlur: endAfterPress })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (!["Enter", ","].includes(event.key)) return;
              event.preventDefault();
              onEndTyping();
            }}
          />
        </ComboboxChips>
        {problem === null ? (
          <ComboboxContent>
            <ComboboxList aria-label={label}>
              <ComboboxCreate onCreate={onEndTyping}>
                Add {typed}
              </ComboboxCreate>
            </ComboboxList>
          </ComboboxContent>
        ) : null}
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

export function TagListField({
  label,
  name,
  list,
  limit = 8,
  problem = null,
  isFilter = false,
  onChange,
}: {
  readonly label: string;
  readonly name?: string;
  readonly list: TagList;
  readonly limit?: number;
  readonly problem?: string | null;
  readonly isFilter?: boolean;
  readonly onChange: (list: TagList) => void;
}): React.JSX.Element {
  const [found, setFound] = React.useState<string | null>(null);
  return (
    <TagField
      label={label}
      {...(name === undefined ? {} : { name })}
      placeholder="Type a tag and press Enter"
      tags={list.tags}
      typed={list.typed}
      limit={limit}
      isFilter={isFilter}
      problem={list.typed.trim() === "" ? null : (found ?? problem)}
      onChange={(tags) => {
        setFound(null);
        onChange({ ...list, tags });
      }}
      onType={(typed) => {
        setFound(null);
        onChange({ ...list, typed });
      }}
      onEndTyping={() => {
        if (list.typed.trim() === "") return;
        const added = addTypedTags(list, limit);
        setFound(added.problem);
        onChange({ tags: added.tags, typed: added.rest });
      }}
    />
  );
}
