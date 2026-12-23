"use client";

import {
  Select as UiSelect,
  SelectContent as UiSelectContent,
  SelectItem as UiSelectItem,
  SelectItemIndicator as UiSelectItemIndicator,
  SelectItemText as UiSelectItemText,
  SelectLabel as UiSelectLabel,
  SelectList as UiSelectList,
  SelectTrigger as UiSelectTrigger,
  SelectValue as UiSelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronDown } from "lucide-react";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  UiSelect as Select,
  UiSelectItemIndicator as SelectItemIndicator,
  UiSelectItemText as SelectItemText,
  UiSelectLabel as SelectLabel,
  UiSelectList as SelectList,
  UiSelectValue as SelectValue,
};

type UiSelectTriggerProps = React.ComponentProps<typeof UiSelectTrigger>;
export interface SelectTriggerProps extends Omit<
  UiSelectTriggerProps,
  "className" | "children"
> {
  readonly className?: string | undefined;
  readonly children?: React.ReactNode;
}

export function SelectTrigger({
  className,
  children,
  ...props
}: SelectTriggerProps): React.JSX.Element {
  return (
    <UiSelectTrigger
      className={cn(
        "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-edge bg-surface px-3 text-sm text-ink hover:border-edge-strong cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="truncate">{children}</span>
      <ChevronDown
        className="h-4 w-4 shrink-0 text-ink-muted"
        aria-hidden="true"
      />
    </UiSelectTrigger>
  );
}

type UiSelectContentProps = React.ComponentProps<typeof UiSelectContent>;
export interface SelectContentProps extends Omit<
  UiSelectContentProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function SelectContent({
  className,
  ...props
}: SelectContentProps): React.JSX.Element | null {
  return (
    <UiSelectContent
      className={cn(
        "z-50 min-w-[12rem] rounded-lg border border-edge bg-surface p-1 text-ink shadow-card",
        className,
      )}
      {...props}
    />
  );
}

type UiSelectItemProps<T = string> = React.ComponentProps<
  typeof UiSelectItem<T>
>;
export interface SelectItemProps<T = string> extends Omit<
  UiSelectItemProps<T>,
  "className" | "children"
> {
  readonly className?: string | undefined;
  readonly leading?: React.ReactNode;
  readonly children?: React.ReactNode;
}

function extractSelectItemText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractSelectItemText).join("");
  }
  return "";
}

export function SelectItem<T = string>({
  className,
  leading,
  children,
  label,
  ...props
}: SelectItemProps<T>): React.ReactNode {
  const flattenedText = extractSelectItemText(children)
    .replace(/\s+/g, " ")
    .trim();
  const resolvedLabel =
    label ?? (flattenedText !== "" ? flattenedText : undefined);
  const textChild =
    typeof children === "string" ? children : (resolvedLabel ?? children);
  return (
    <UiSelectItem
      className={cn(
        "relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink outline-none data-[highlighted]:bg-surface-hover data-[selected]:font-medium",
        className,
      )}
      {...(resolvedLabel !== undefined ? { label: resolvedLabel } : {})}
      {...props}
    >
      {leading !== undefined ? (
        <span className="inline-flex min-w-0 items-center gap-2">
          {leading}
          <UiSelectItemText>{textChild}</UiSelectItemText>
        </span>
      ) : (
        <UiSelectItemText>{textChild}</UiSelectItemText>
      )}
      <UiSelectItemIndicator>
        <Check className="h-4 w-4 text-accent" aria-hidden="true" />
      </UiSelectItemIndicator>
    </UiSelectItem>
  );
}
