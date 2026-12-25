"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Checkbox,
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxContent,
  ComboboxCreate,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@nech/ui";
import * as React from "react";
import { READY_AFTER_MS } from "../../lib/decision-guard";

export function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly (
    string | { readonly id: string; readonly label: string }
  )[];
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <Select
      value={value}
      onValueChange={(item) => {
        if (typeof item === "string") onChange(item);
      }}
    >
      <SelectLabel className="mb-1 block text-sm font-medium">
        {label}
      </SelectLabel>
      <SelectTrigger
        disabled={disabled}
        aria-label={label}
        className="max-sm:h-10"
      >
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectList>
          {options.map((item) =>
            typeof item === "string" ? (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ) : (
              <SelectItem key={item.id} value={item.id}>
                {item.label}
              </SelectItem>
            ),
          )}
        </SelectList>
      </SelectContent>
    </Select>
  );
}

export function Check({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (value: boolean) => void;
  readonly disabled?: boolean;
}) {
  const id = React.useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

export function MultiChoice({
  label,
  values,
  options,
  onChange,
  limit = 8,
}: {
  readonly label: string;
  readonly values: readonly string[];
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  readonly onChange: (values: readonly string[]) => void;
  readonly limit?: number;
}) {
  const [query, setQuery] = React.useState("");
  const id = React.useId();
  const display = (value: string) =>
    options?.find((o) => o.id === value)?.label ?? value;
  const add = (text: string) => {
    const tag = text.trim().toLowerCase();
    if (
      values.length < limit &&
      /^[a-z0-9](?:[a-z0-9._:-]{0,62}[a-z0-9])?$/.test(tag)
    ) {
      onChange([...new Set([...values, tag])]);
      setQuery("");
    }
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Combobox<string, true>
        multiple
        maxSelected={limit}
        value={[...values]}
        onValueChange={onChange}
        query={query}
        onQueryChange={setQuery}
        itemToLabel={display}
      >
        <ComboboxChips>
          {values.map((v) => (
            <ComboboxChip key={v} value={v}>
              {display(v)}
              <ComboboxChipRemove aria-label={"Remove " + display(v)}>
                ×
              </ComboboxChipRemove>
            </ComboboxChip>
          ))}
          <ComboboxInput
            id={id}
            aria-label={label}
            placeholder={
              options ? "Find a memory" : "Type a tag and press Enter"
            }
            onKeyDown={(event) => {
              if (!options && ["Enter", ","].includes(event.key)) {
                event.preventDefault();
                add(query);
              }
            }}
          />
        </ComboboxChips>
        <ComboboxContent>
          <ComboboxList aria-label={label}>
            {options ? (
              options.map((o) => (
                <ComboboxItem key={o.id} value={o.id} label={o.label}>
                  {o.label}
                </ComboboxItem>
              ))
            ) : (
              <ComboboxCreate onCreate={add}>Add {query}</ComboboxCreate>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}

function ConfirmButton({
  label,
  disabled,
  onConfirm,
}: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onConfirm: () => void;
}): React.JSX.Element {
  const [isReady, setIsReady] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setIsReady(true), READY_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Button disabled={disabled || !isReady} onClick={onConfirm}>
      Confirm {label.toLowerCase()}
    </Button>
  );
}

export function ConfirmAction({
  label,
  target,
  disabled = false,
  onConfirm,
}: {
  readonly label: string;
  readonly target?: string;
  readonly disabled?: boolean;
  readonly onConfirm: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="max-sm:min-h-10"
        disabled={disabled}
        aria-label={target === undefined ? undefined : `${label} for ${target}`}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>{label}?</AlertDialogTitle>
          <AlertDialogDescription>
            {target === undefined ? null : `This is for ${target}. `}
            This change takes effect immediately.
          </AlertDialogDescription>
          <div className="mt-4 flex gap-2">
            <AlertDialogClose>Go back</AlertDialogClose>
            <ConfirmButton
              label={label}
              disabled={disabled}
              onConfirm={() => {
                setOpen(false);
                onConfirm();
              }}
            />
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function TextField({
  label,
  value,
  onChange,
  multiline = false,
  disabled = false,
  isReadOnly = false,
  isDate = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly multiline?: boolean;
  readonly disabled?: boolean;
  readonly isReadOnly?: boolean;
  readonly isDate?: boolean;
}) {
  const id = React.useId();
  const field = {
    id,
    disabled,
    readOnly: isReadOnly,
    value,
    onChange: (event: { readonly currentTarget: { readonly value: string } }) =>
      onChange(event.currentTarget.value),
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea {...field} />
      ) : (
        <Input {...field} type={isDate ? "date" : "text"} />
      )}
    </div>
  );
}
