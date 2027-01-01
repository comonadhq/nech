import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../lib/cn";

export const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium",
  {
    variants: {
      tone: {
        neutral: "bg-surface-subtle text-ink-secondary border border-edge",
        strong: "border border-ink bg-ink text-canvas",
        accent: "bg-accent-subtle text-accent border border-accent/20",
        success: "bg-success-subtle text-success border border-success/20",
        warning: "bg-warning-subtle text-warning border border-warning/20",
        danger: "bg-danger-subtle text-danger border border-danger/20",
        sidebar:
          "bg-sidebar-surface text-sidebar-muted border border-sidebar-border",
      },
    },
    defaultVariants: {
      tone: "neutral",
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({
  tone,
  className,
  ...props
}: BadgeProps): React.JSX.Element {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
