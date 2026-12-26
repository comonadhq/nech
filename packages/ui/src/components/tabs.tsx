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

type TabsLook = "box" | "line";

const LIST_LOOKS: Readonly<Record<TabsLook, string>> = {
  box: "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-edge bg-surface-subtle p-1",
  line: "flex h-9 w-full shrink-0 items-stretch gap-1 overflow-x-auto overflow-y-hidden border-b border-edge bg-surface px-2 [scrollbar-width:none] touch:h-11 touch:gap-0",
};

const TAB_LOOKS: Readonly<Record<TabsLook, string>> = {
  box: "grow rounded-md px-3 py-1.5 text-sm data-[selected]:bg-surface data-[selected]:shadow-xs",
  line: "relative px-2 text-[0.8125rem]/[1.125rem] focus-visible:-outline-offset-2 data-[selected]:after:absolute data-[selected]:after:inset-x-0 data-[selected]:after:bottom-0 data-[selected]:after:h-0.5 data-[selected]:after:bg-accent forced-colors:data-[selected]:after:bg-[Highlight]",
};

type UiTabsListProps = React.ComponentProps<typeof UiTabsList>;
export interface TabsListProps extends Omit<UiTabsListProps, "className"> {
  readonly look?: TabsLook | undefined;
  readonly className?: string | undefined;
}

export function TabsList({
  look = "box",
  className,
  ...props
}: TabsListProps): React.JSX.Element | null {
  return <UiTabsList className={cn(LIST_LOOKS[look], className)} {...props} />;
}

type UiTabsTabProps = React.ComponentProps<typeof UiTabsTab>;
export interface TabsTabProps extends Omit<UiTabsTabProps, "className"> {
  readonly look?: TabsLook | undefined;
  readonly className?: string | undefined;
}

export function TabsTab({
  look = "box",
  className,
  ...props
}: TabsTabProps): React.JSX.Element | null {
  return (
    <UiTabsTab
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap font-medium text-ink-muted transition-colors hover:text-ink data-[selected]:text-ink",
        TAB_LOOKS[look],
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
