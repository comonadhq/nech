import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../lib/cn";

const alertVariants = cva(
  "rounded-lg border px-4 py-3 text-sm leading-relaxed",
  {
    variants: {
      tone: {
        info: "border-accent/25 bg-accent-subtle text-ink",
        success: "border-success/25 bg-success-subtle text-success",
        warning: "border-warning/25 bg-warning-subtle text-warning",
        danger: "border-danger/30 bg-danger-subtle text-danger",
      },
    },
    defaultVariants: {
      tone: "info",
    },
  },
);

export interface AlertProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof alertVariants> {
  readonly live?: "polite" | "assertive" | undefined;
}

export function Alert({
  tone,
  live,
  className,
  ...props
}: AlertProps): React.JSX.Element {
  const role = tone === "danger" ? "alert" : "status";
  return (
    <div
      role={role}
      aria-live={live ?? (tone === "danger" ? "assertive" : "polite")}
      className={cn(alertVariants({ tone }), className)}
      {...props}
    />
  );
}

export function AlertTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>): React.JSX.Element {
  return <p className={cn("font-semibold", className)} {...props} />;
}

export function AlertDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>): React.JSX.Element {
  return <p className={cn("mt-0.5 text-sm", className)} {...props} />;
}
