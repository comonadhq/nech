"use client";

import {
  createSwitchController,
  Switch as UiSwitch,
  SwitchThumb as UiSwitchThumb,
} from "@ui-sdk/react/switch";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createSwitchController };

type UiSwitchProps = React.ComponentProps<typeof UiSwitch>;
export interface SwitchProps extends Omit<UiSwitchProps, "className"> {
  readonly className?: string | undefined;
}

export function Switch({
  className,
  children,
  ...props
}: SwitchProps): React.JSX.Element {
  return (
    <UiSwitch
      className={cn(
        "inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-edge-strong bg-surface-subtle p-0.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring data-[checked]:border-accent data-[checked]:bg-accent disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children ?? <SwitchThumb />}
    </UiSwitch>
  );
}

type UiSwitchThumbProps = React.ComponentProps<typeof UiSwitchThumb>;
export interface SwitchThumbProps extends Omit<
  UiSwitchThumbProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function SwitchThumb({
  className,
  ...props
}: SwitchThumbProps): React.JSX.Element | null {
  return (
    <UiSwitchThumb
      className={cn(
        "block h-3.5 w-3.5 rounded-full bg-surface shadow-xs transition-transform data-[checked]:translate-x-4",
        className,
      )}
      {...props}
    />
  );
}
