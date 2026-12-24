"use client";

import {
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
  Settings,
  ShieldCheck,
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

const GROUP_ICONS: Readonly<Record<NavigationGroupId, LucideIcon>> = {
  approvals: ShieldCheck,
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
  return (
    <>
      {groups.map((group) => {
        const Icon = GROUP_ICONS[group.id];
        const isActive = isActiveGroup(group, pathname);
        return (
          <Tooltip key={group.id}>
            <TooltipTrigger
              aria-label={group.name}
              data-active={isActive ? "true" : "false"}
              aria-current={groupCurrent(group, pathname)}
              render={
                <Link href={group.href} className={RAIL_ICON_BUTTON_CLASS} />
              }
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="right">{group.name}</TooltipContent>
          </Tooltip>
        );
      })}
    </>
  );
}
