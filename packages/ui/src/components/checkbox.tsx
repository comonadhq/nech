"use client";

import {
  Checkbox as UiCheckbox,
  CheckboxIndicator as UiCheckboxIndicator,
} from "@ui-sdk/react/checkbox";
import { Check } from "lucide-react";
import type * as React from "react";
import { cn } from "../lib/cn";

type UiCheckboxProps = React.ComponentProps<typeof UiCheckbox>;

export interface CheckboxProps extends Omit<UiCheckboxProps, "className"> {
  readonly className?: string | undefined;
}

export function Checkbox({
  className,
  children,
  ...props
}: CheckboxProps): React.JSX.Element {
  return (
    <UiCheckbox
      className={cn(
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-edge-strong bg-surface text-accent-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring data-[checked]:border-accent data-[checked]:bg-accent disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
        className,
      )}
      {...props}
    >
      {children ?? (
        <UiCheckboxIndicator className="flex items-center justify-center">
          <Check className="h-3 w-3" aria-hidden="true" />
        </UiCheckboxIndicator>
      )}
    </UiCheckbox>
  );
}
