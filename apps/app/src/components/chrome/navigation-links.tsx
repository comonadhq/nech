"use client";

import {
  Badge,
  Button,
  buttonVariants,
  cn,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@nech/ui";
import {
  BookOpen,
  ClipboardCheck,
  House,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import {
  isActiveGroup,
  type NavigationGroup,
  type NavigationGroupId,
} from "../../lib/navigation-model";
import { useNeedsYouCount } from "../home/needs-you-count";

function formatCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

function describeGroup(group: NavigationGroup, needsYou: number | null) {
  return group.id === "home" && needsYou !== null && needsYou > 0
    ? `${group.name}, ${needsYou} ${needsYou === 1 ? "needs" : "need"} you`
    : group.name;
}

const GROUP_ICONS: Readonly<Record<NavigationGroupId, LucideIcon>> = {
  home: House,
  work: ClipboardCheck,
  people: Users,
  library: BookOpen,
  settings: Settings,
};

export const RAIL_ICON_BUTTON_CLASS = cn(
  buttonVariants({ variant: "sidebar", size: "icon" }),
  "relative h-9 w-9 justify-center text-sidebar-ink",
);

function groupCurrent(
  group: NavigationGroup,
  pathname: string | null,
): "page" | "true" | undefined {
  if (!isActiveGroup(group, pathname)) return undefined;
  return group.href === pathname ? "page" : "true";
}

export function NavigationLinks({
  groups,
  pathname,
  onNavigate,
}: {
  readonly groups: readonly NavigationGroup[];
  readonly pathname: string | null;
  readonly onNavigate?: (() => void) | undefined;
}): React.JSX.Element {
  const needsYou = useNeedsYouCount();
  return (
    <>
      {groups.map((group) => {
        const Icon = GROUP_ICONS[group.id];
        const isActive = isActiveGroup(group, pathname);
        return (
          <Button
            key={group.id}
            variant="sidebar"
            size="sm"
            data-active={isActive}
            aria-current={groupCurrent(group, pathname)}
            render={<Link href={group.href} onClick={() => onNavigate?.()} />}
            className="px-2.5"
          >
            <Icon className="h-4 w-4" aria-hidden />
            {group.name}
            {group.id === "home" && needsYou !== null && needsYou > 0 ? (
              <Badge tone="accent" className="ml-auto">
                <span data-testid="needs-you-count">
                  {formatCount(needsYou)}
                </span>
                <span className="sr-only">
                  {needsYou === 1 ? " needs you" : " need you"}
                </span>
              </Badge>
            ) : null}
          </Button>
        );
      })}
    </>
  );
}

export function RailNavigationLinks({
  groups,
  pathname,
}: {
  readonly groups: readonly NavigationGroup[];
  readonly pathname: string | null;
}): React.JSX.Element {
  const needsYou = useNeedsYouCount();
  return (
    <>
      {groups.map((group) => {
        const Icon = GROUP_ICONS[group.id];
        const isActive = isActiveGroup(group, pathname);
        return (
          <Tooltip key={group.id}>
            <TooltipTrigger
              aria-label={describeGroup(group, needsYou)}
              data-active={isActive ? "true" : "false"}
              aria-current={groupCurrent(group, pathname)}
              render={
                <Link href={group.href} className={RAIL_ICON_BUTTON_CLASS} />
              }
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {group.id === "home" && needsYou !== null && needsYou > 0 ? (
                <span
                  aria-hidden="true"
                  data-testid="needs-you-count"
                  className="absolute -top-0.5 -right-0.5 rounded-full bg-accent px-1 text-[10px] font-semibold text-accent-ink"
                >
                  {formatCount(needsYou)}
                </span>
              ) : null}
            </TooltipTrigger>
            <TooltipContent side="right">
              {describeGroup(group, needsYou)}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </>
  );
}
