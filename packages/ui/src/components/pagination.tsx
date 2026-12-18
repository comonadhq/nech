"use client";

import {
  createPaginationController,
  Pagination as UiPagination,
  PaginationEllipsis as UiPaginationEllipsis,
  PaginationFirst as UiPaginationFirst,
  PaginationItem as UiPaginationItem,
  PaginationLast as UiPaginationLast,
  PaginationLink as UiPaginationLink,
  PaginationList as UiPaginationList,
  PaginationNext as UiPaginationNext,
  PaginationPrevious as UiPaginationPrevious,
  paginationRange,
} from "@ui-sdk/react/pagination";
import type * as React from "react";
import { cn } from "../lib/cn";

export {
  createPaginationController,
  paginationRange,
  UiPagination as Pagination,
  UiPaginationItem as PaginationItem,
};

type UiPaginationListProps = React.ComponentProps<typeof UiPaginationList>;
export interface PaginationListProps extends Omit<
  UiPaginationListProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PaginationList({
  className,
  ...props
}: PaginationListProps): React.JSX.Element | null {
  return (
    <UiPaginationList
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  );
}

const pageLinkClass =
  "inline-flex h-8 min-w-8 items-center justify-center rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover cursor-pointer data-[current]:border-accent data-[current]:bg-accent data-[current]:text-accent-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

type UiPaginationLinkProps = React.ComponentProps<typeof UiPaginationLink>;
export interface PaginationLinkProps extends Omit<
  UiPaginationLinkProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PaginationLink({
  className,
  ...props
}: PaginationLinkProps): React.JSX.Element | null {
  return (
    <UiPaginationLink className={cn(pageLinkClass, className)} {...props} />
  );
}

type UiPaginationPreviousProps = React.ComponentProps<
  typeof UiPaginationPrevious
>;
export interface PaginationPreviousProps extends Omit<
  UiPaginationPreviousProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PaginationPrevious({
  className,
  ...props
}: PaginationPreviousProps): React.JSX.Element | null {
  return (
    <UiPaginationPrevious className={cn(pageLinkClass, className)} {...props} />
  );
}

type UiPaginationNextProps = React.ComponentProps<typeof UiPaginationNext>;
export interface PaginationNextProps extends Omit<
  UiPaginationNextProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PaginationNext({
  className,
  ...props
}: PaginationNextProps): React.JSX.Element | null {
  return (
    <UiPaginationNext className={cn(pageLinkClass, className)} {...props} />
  );
}

type UiPaginationFirstProps = React.ComponentProps<typeof UiPaginationFirst>;
export interface PaginationFirstProps extends Omit<
  UiPaginationFirstProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PaginationFirst({
  className,
  ...props
}: PaginationFirstProps): React.JSX.Element | null {
  return (
    <UiPaginationFirst className={cn(pageLinkClass, className)} {...props} />
  );
}

type UiPaginationLastProps = React.ComponentProps<typeof UiPaginationLast>;
export interface PaginationLastProps extends Omit<
  UiPaginationLastProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PaginationLast({
  className,
  ...props
}: PaginationLastProps): React.JSX.Element | null {
  return (
    <UiPaginationLast className={cn(pageLinkClass, className)} {...props} />
  );
}

type UiPaginationEllipsisProps = React.ComponentProps<
  typeof UiPaginationEllipsis
>;
export interface PaginationEllipsisProps extends Omit<
  UiPaginationEllipsisProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function PaginationEllipsis({
  className,
  ...props
}: PaginationEllipsisProps): React.JSX.Element {
  return (
    <UiPaginationEllipsis
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center text-xs text-ink-muted",
        className,
      )}
      {...props}
    />
  );
}
