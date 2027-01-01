"use client";

import { Textarea as UiTextarea } from "@ui-sdk/react/textarea";
import type * as React from "react";
import { cn } from "../lib/cn";
import { useOnlyTypedText } from "../lib/use-only-typed-text";

type UiTextareaProps = React.ComponentProps<typeof UiTextarea>;

export interface TextareaProps extends Omit<UiTextareaProps, "className"> {
  readonly className?: string | undefined;
}

export function Textarea({
  ref,
  className,
  ...props
}: TextareaProps): React.JSX.Element | null {
  return (
    <UiTextarea
      ref={useOnlyTypedText(ref)}
      autoComplete="off"
      className={cn(
        "flex min-h-[84px] w-full rounded-md border border-edge bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted transition-colors hover:border-edge-strong focus-visible:border-accent disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}
