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
        className="max-md:min-h-11 touch:min-h-11"
      >
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere] max-md:[&_[role=option]]:min-h-11 touch:[&_[role=option]]:min-h-11">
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
  readonly onChange: (
    value: boolean,
    press: { readonly detail: number },
  ) => void;
  readonly disabled?: boolean;
}) {
  const id = React.useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next, { event }) =>
          onChange(next === true, {
            detail: event !== undefined && "detail" in event ? event.detail : 0,
          })
        }
      />
      <Label htmlFor={id}>{label}</Label>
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
