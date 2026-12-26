"use client";

import { Button as UiButton } from "@ui-sdk/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../lib/cn";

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
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-9 px-4 text-sm",
        lg: "h-10 px-5 text-sm touch:min-h-11",
        icon: "h-9 w-9 p-0",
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
