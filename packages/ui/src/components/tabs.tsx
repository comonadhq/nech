"use client";

import {
  Tabs as UiTabs,
  TabsIndicator as UiTabsIndicator,
  TabsList as UiTabsList,
  TabsPanel as UiTabsPanel,
  TabsTab as UiTabsTab,
} from "@ui-sdk/react/tabs";
import type * as React from "react";
import { cn } from "../lib/cn";

export { UiTabs as Tabs, UiTabsIndicator as TabsIndicator };

type UiTabsListProps = React.ComponentProps<typeof UiTabsList>;
export interface TabsListProps extends Omit<UiTabsListProps, "className"> {
  readonly className?: string | undefined;
}

export function TabsList({
  className,
  ...props
}: TabsListProps): React.JSX.Element | null {
  return (
    <UiTabsList
      className={cn(
        "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-edge bg-surface-subtle p-1",
        className,
      )}
      {...props}
    />
  );
}

type UiTabsTabProps = React.ComponentProps<typeof UiTabsTab>;
export interface TabsTabProps extends Omit<UiTabsTabProps, "className"> {
  readonly className?: string | undefined;
}

export function TabsTab({
  className,
  ...props
}: TabsTabProps): React.JSX.Element | null {
  return (
    <UiTabsTab
      className={cn(
        "inline-flex grow shrink-0 items-center justify-center whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium text-ink-muted transition-colors cursor-pointer hover:text-ink data-[selected]:bg-surface data-[selected]:text-ink data-[selected]:shadow-xs",
        className,
      )}
      {...props}
    />
  );
}

type UiTabsPanelProps = React.ComponentProps<typeof UiTabsPanel>;
export interface TabsPanelProps extends Omit<UiTabsPanelProps, "className"> {
  readonly className?: string | undefined;
}

export function TabsPanel({
  className,
  ...props
}: TabsPanelProps): React.JSX.Element | null {
  return (
    <UiTabsPanel className={cn("mt-4 outline-none", className)} {...props} />
  );
}
