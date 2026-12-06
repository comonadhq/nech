"use client";

import {
  Avatar as UiAvatar,
  AvatarFallback as UiAvatarFallback,
  AvatarImage as UiAvatarImage,
} from "@ui-sdk/react/avatar";
import type * as React from "react";
import { cn } from "../lib/cn";

type UiAvatarProps = React.ComponentProps<typeof UiAvatar>;
export interface AvatarProps extends Omit<UiAvatarProps, "className"> {
  readonly className?: string | undefined;
}

export function Avatar({
  className,
  ...props
}: AvatarProps): React.ReactElement | null {
  return (
    <UiAvatar
      className={cn(
        "relative inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-subtle text-xs font-semibold text-accent border border-edge",
        className,
      )}
      {...props}
    />
  );
}

export { UiAvatarImage as AvatarImage };

type UiAvatarFallbackProps = React.ComponentProps<typeof UiAvatarFallback>;
export interface AvatarFallbackProps extends Omit<
  UiAvatarFallbackProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function AvatarFallback({
  className,
  ...props
}: AvatarFallbackProps): React.JSX.Element | null {
  return (
    <UiAvatarFallback
      className={cn(
        "flex h-full w-full items-center justify-center uppercase tracking-wide",
        className,
      )}
      {...props}
    />
  );
}
