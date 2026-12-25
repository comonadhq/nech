"use client";

import { Button as UiButton } from "@ui-sdk/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../lib/cn";
import { CONTROL_TEXT } from "../lib/list-text";

const COMPACT = `shrink-0 gap-1.5 whitespace-nowrap rounded-sm touch:rounded-lg ${CONTROL_TEXT}`;

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors cursor-pointer select-none disabled:cursor-not-allowed disabled:opacity-50 data-[pending]:opacity-75",
  {
    variants: {
      variant: {
        primary:
          "bg-accent text-accent-ink hover:bg-accent-hover shadow-xs border border-transparent",
        secondary:
          "bg-surface text-ink border border-edge hover:bg-surface-hover shadow-xs",
        ghost:
          "bg-transparent text-ink-secondary hover:bg-surface-hover hover:text-ink",
        sidebar:
          "w-full justify-start bg-transparent text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink data-[active=true]:bg-sidebar-surface data-[active=true]:text-sidebar-ink data-[active=true]:font-semibold",
        danger:
          "bg-danger text-danger-ink hover:opacity-90 border border-transparent",
        attention:
          "bg-warning-subtle text-warning border border-warning/45 hover:border-warning",
        "danger-line":
          "bg-surface text-danger border border-edge-strong hover:bg-danger-subtle",
        inverse:
          "bg-transparent text-canvas hover:bg-canvas/20 focus-visible:-outline-offset-2 focus-visible:outline-canvas",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-9 px-4 text-sm",
        lg: "h-10 px-5 text-sm",
        icon: "h-9 w-9 p-0",
        bar: `${COMPACT} h-(--nech-size-control) px-2.5`,
        "bar-icon": `${COMPACT} h-(--nech-size-control) w-(--nech-size-control) p-0`,
        form: `${COMPACT} h-(--nech-size-form) px-3.5`,
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

type UiButtonProps = React.ComponentProps<typeof UiButton>;

export interface ButtonProps
  extends
    Omit<UiButtonProps, "className">,
    VariantProps<typeof buttonVariants> {
  readonly className?: string | undefined;
}

export function Button({
  variant,
  size,
  className,
  ...props
}: ButtonProps): React.JSX.Element | null {
  return (
    <UiButton
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
