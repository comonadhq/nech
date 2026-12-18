"use client";

import {
  createFileInputController,
  FileInput as UiFileInput,
  FileInputDropzone as UiFileInputDropzone,
  FileInputItem as UiFileInputItem,
  FileInputItemRemove as UiFileInputItemRemove,
  FileInputList as UiFileInputList,
  FileInputTrigger as UiFileInputTrigger,
  formatFileSize,
} from "@ui-sdk/react/file-input";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createFileInputController, formatFileSize };

type UiFileInputProps = React.ComponentProps<typeof UiFileInput>;
export interface FileInputProps extends Omit<UiFileInputProps, "className"> {
  readonly className?: string | undefined;
}

export function FileInput({
  className,
  ...props
}: FileInputProps): React.JSX.Element | null {
  return (
    <UiFileInput className={cn("flex flex-col gap-2", className)} {...props} />
  );
}

type UiFileInputDropzoneProps = React.ComponentProps<
  typeof UiFileInputDropzone
>;
export interface FileInputDropzoneProps extends Omit<
  UiFileInputDropzoneProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function FileInputDropzone({
  className,
  ...props
}: FileInputDropzoneProps): React.JSX.Element | null {
  return (
    <UiFileInputDropzone
      className={cn(
        "flex flex-col items-start gap-2 rounded-lg border border-dashed border-edge-strong bg-surface-subtle p-3 text-sm text-ink-secondary transition-colors data-[dragging]:border-accent data-[dragging]:bg-accent-subtle",
        className,
      )}
      {...props}
    />
  );
}

type UiFileInputTriggerProps = React.ComponentProps<typeof UiFileInputTrigger>;
export interface FileInputTriggerProps extends Omit<
  UiFileInputTriggerProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function FileInputTrigger({
  className,
  ...props
}: FileInputTriggerProps): React.JSX.Element {
  return (
    <UiFileInputTrigger
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-md border border-edge bg-surface px-3 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-hover cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}

type UiFileInputListProps = React.ComponentProps<typeof UiFileInputList>;
export interface FileInputListProps extends Omit<
  UiFileInputListProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function FileInputList({
  className,
  ...props
}: FileInputListProps): React.JSX.Element | null {
  return (
    <UiFileInputList
      className={cn("flex flex-col gap-1.5", className)}
      {...props}
    />
  );
}

type UiFileInputItemProps = React.ComponentProps<typeof UiFileInputItem>;
export interface FileInputItemProps extends Omit<
  UiFileInputItemProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function FileInputItem({
  className,
  ...props
}: FileInputItemProps): React.JSX.Element {
  return (
    <UiFileInputItem
      className={cn(
        "flex items-center justify-between gap-2 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs text-ink",
        className,
      )}
      {...props}
    />
  );
}

type UiFileInputItemRemoveProps = React.ComponentProps<
  typeof UiFileInputItemRemove
>;
export interface FileInputItemRemoveProps extends Omit<
  UiFileInputItemRemoveProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function FileInputItemRemove({
  className,
  ...props
}: FileInputItemRemoveProps): React.JSX.Element | null {
  return (
    <UiFileInputItemRemove
      className={cn(
        "inline-flex h-6 items-center justify-center rounded px-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-danger cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}
